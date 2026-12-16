/* Admin-only events, organizers and volunteer positions. RLS and the Edge Function recheck every write. */
(async function () {
  const CCD = window.CCD;
  const A = CCD && CCD.admin;
  if (!A || !A.requireSession) return;
  const session = await A.requireSession();
  if (!session) return;
  const sb = A.sb();
  const esc = A.esc;
  const eventForm = document.querySelector('[data-event-form]');
  const organizerForm = document.querySelector('[data-organizer-form]');
  const volunteerForm = document.querySelector('[data-volunteer-form]');
  const speakerForm = document.querySelector('[data-speaker-form]');
  const eventSettingsForm = document.querySelector('[data-event-settings-form]');
  const peopleSection = document.querySelector('[data-event-people]');
  let events = [];
  let batches = [];
  let currentEvent = null;
  let currentOrganizer = null;
  let currentVolunteer = null;
  let currentSpeaker = null;
  let eventSpeakers = [];
  let eventSettingsExists = false;
  let previewObjectUrl = null;

  function notice(message, type = "") {
    A.setNotice(document.querySelector('[data-dashboard-notice]'), message, type);
  }

  async function invoke(action, table, recordId, payload) {
    const { data, error } = await sb.functions.invoke("admin-secure", {
      body: { action, table, ...(recordId ? { record_id: recordId } : {}), ...(payload ? { payload } : {}) }
    });
    if (error || data?.error) {
      notice(data?.error || error?.message || "The operation could not be completed.", "error");
      return null;
    }
    return data?.data ?? data;
  }

  function localDate(value) {
    if (!value) return "";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "";
    date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
    return date.toISOString().slice(0, 16);
  }

  function resetEventForm() {
    eventForm.reset();
    eventForm.elements.namedItem("id").value = "";
    document.querySelector("[data-event-form-title]").textContent = "Create an event";
    document.querySelector("[data-event-image-current]").textContent = "";
    document.querySelector("[data-event-image-preview-wrap]").hidden = true;
    document.querySelector("[data-event-image-preview]").removeAttribute("src");
    if (previewObjectUrl) URL.revokeObjectURL(previewObjectUrl);
    previewObjectUrl = null;
    eventForm.querySelector('[type="submit"]').textContent = "Save event";
  }

  async function loadEvents() {
    const tbody = document.querySelector("[data-events-table]");
    const { data, error } = await sb.from("events")
      .select("id,title,event_type,event_date,venue,description,image_url,status")
      .order("event_date", { ascending: false }).limit(200);
    if (error) {
      tbody.innerHTML = '<tr><td colspan="4" class="muted">Could not load events. Apply the security_hardening.sql migration.</td></tr>';
      return;
    }
    events = data || [];
    tbody.innerHTML = events.length ? events.map((event) => `
      <tr>
        <td><strong>${esc(event.title)}</strong><div class="muted">${esc(event.event_type || event.venue || "")}</div></td>
        <td>${event.event_date ? esc(new Date(event.event_date).toLocaleString()) : "—"}</td>
        <td><span class="status ${esc(event.status)}">${esc(event.status)}</span></td>
        <td><div class="toolbar"><button class="btn btn-secondary btn-sm" data-edit-event="${esc(event.id)}">Edit</button><button class="btn btn-secondary btn-sm" data-manage-event="${esc(event.id)}">Team & volunteers</button><button class="btn btn-secondary btn-sm" data-toggle-event="${esc(event.id)}">${event.status === "published" ? "Archive" : "Publish"}</button><button class="btn btn-secondary btn-sm" data-delete-event="${esc(event.id)}">Delete</button></div></td>
      </tr>`).join("") : '<tr><td colspan="4" class="muted">No events yet. Create one above.</td></tr>';

    tbody.querySelectorAll("[data-edit-event]").forEach((button) => button.addEventListener("click", () => {
      const event = events.find((row) => row.id === button.dataset.editEvent);
      if (!event) return;
      eventForm.elements.namedItem("id").value = event.id;
      eventForm.elements.namedItem("title").value = event.title || "";
      eventForm.elements.namedItem("event_type").value = event.event_type || "";
      eventForm.elements.namedItem("event_date").value = localDate(event.event_date);
      eventForm.elements.namedItem("venue").value = event.venue || "";
      eventForm.elements.namedItem("description").value = event.description || "";
      eventForm.elements.namedItem("status").value = event.status || "draft";
      eventForm.elements.namedItem("image").value = "";
      eventForm.elements.namedItem("whatsapp_invite_url").value = "";
      sb.from("event_private_settings").select("whatsapp_invite_url").eq("event_id", event.id).maybeSingle()
        .then(({ data }) => { if (data?.whatsapp_invite_url && eventForm.elements.namedItem("id").value === event.id) eventForm.elements.namedItem("whatsapp_invite_url").value = data.whatsapp_invite_url; });
      if (previewObjectUrl) URL.revokeObjectURL(previewObjectUrl);
      previewObjectUrl = null;
      const currentImage = document.querySelector("[data-event-image-current]");
      const previewWrap = document.querySelector("[data-event-image-preview-wrap]");
      const preview = document.querySelector("[data-event-image-preview]");
      currentImage.textContent = event.image_url ? "Current cover image. Upload another image to replace it." : "No cover image is set.";
      preview.src = event.image_url || "";
      previewWrap.hidden = !event.image_url;
      document.querySelector("[data-event-form-title]").textContent = event.status === "published" ? "Edit published event" : "Edit event";
      eventForm.querySelector('[type="submit"]').textContent = "Update event";
      eventForm.scrollIntoView({ behavior: "smooth", block: "start" });
    }));
    tbody.querySelectorAll("[data-delete-event]").forEach((button) => button.addEventListener("click", async () => {
      const event = events.find((row) => row.id === button.dataset.deleteEvent);
      if (!event) return;
      if (!window.confirm(`Delete "${event.title}" permanently? Its organizers, speakers, volunteer roles and registrations will be deleted too. This cannot be undone.`)) return;
      button.disabled = true;
      if (await invoke("delete", "events", event.id)) {
        notice("Event deleted.", "success");
        if (eventForm.elements.namedItem("id").value === event.id) resetEventForm();
        if (currentEvent && currentEvent.id === event.id) { currentEvent = null; peopleSection.hidden = true; }
        await loadEvents();
      } else { button.disabled = false; }
    }));
    tbody.querySelectorAll("[data-manage-event]").forEach((button) => button.addEventListener("click", () => openEventTeam(button.dataset.manageEvent)));
    tbody.querySelectorAll("[data-toggle-event]").forEach((button) => button.addEventListener("click", async () => {
      const event = events.find((row) => row.id === button.dataset.toggleEvent);
      if (!event) return;
      const status = event.status === "published" ? "archived" : "published";
      if (await invoke("update", "events", event.id, { status })) {
        notice(status === "published" ? "Event published." : "Event archived.", "success");
        loadEvents();
      }
    }));
  }

  eventForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const id = eventForm.elements.namedItem("id").value;
    const previous = events.find((row) => row.id === id);
    const file = eventForm.elements.namedItem("image").files[0];
    const save = eventForm.querySelector('[type="submit"]');
    save.disabled = true;
    try {
      const uploaded = file ? await CCD.uploadPublicMedia(file, "events/covers", true) : null;
      const rawDate = eventForm.elements.namedItem("event_date").value;
      const payload = {
        title: eventForm.elements.namedItem("title").value.trim(),
        event_type: eventForm.elements.namedItem("event_type").value.trim() || null,
        event_date: rawDate ? new Date(rawDate).toISOString() : null,
        venue: eventForm.elements.namedItem("venue").value.trim() || null,
        description: eventForm.elements.namedItem("description").value.trim() || null,
        image_url: uploaded?.public_url || previous?.image_url || null,
        status: eventForm.elements.namedItem("status").value,
      };
      const whatsapp = eventForm.elements.namedItem("whatsapp_invite_url").value.trim();
      if (whatsapp && !/^https:\/\/chat\.whatsapp\.com\/.+/.test(whatsapp)) {
        notice("The WhatsApp link must start with https://chat.whatsapp.com/", "error");
        return;
      }
      const result = await invoke(id ? "update" : "insert", "events", id, payload);
      if (result) {
        const savedId = id || result.id;
        if (whatsapp && savedId) {
          const { data: existing } = await sb.from("event_private_settings").select("event_id").eq("event_id", savedId).maybeSingle();
          const saved = await invoke(existing ? "update" : "insert", "event_private_settings", savedId, { event_id: savedId, whatsapp_invite_url: whatsapp });
          if (!saved) return;
        }
        notice(whatsapp ? "Event saved. Registration is open once it is published." : "Event saved. Add a WhatsApp waiting room link to open registration.", "success");
        resetEventForm();
        await loadEvents();
      }
    } catch (error) {
      notice(error.message || "Could not upload the event image.", "error");
    } finally { save.disabled = false; }
  });
  eventForm.elements.namedItem("image").addEventListener("change", (event) => {
    const file = event.currentTarget.files[0];
    const previewWrap = document.querySelector("[data-event-image-preview-wrap]");
    const preview = document.querySelector("[data-event-image-preview]");
    if (!file) return;
    if (previewObjectUrl) URL.revokeObjectURL(previewObjectUrl);
    previewObjectUrl = URL.createObjectURL(file);
    preview.src = previewObjectUrl;
    previewWrap.hidden = false;
    document.querySelector("[data-event-image-current]").textContent = "New cover image selected. It will replace the current image when saved.";
  });
  document.querySelector("[data-event-reset]").addEventListener("click", resetEventForm);

  async function openEventTeam(eventId) {
    currentEvent = events.find((row) => row.id === eventId);
    if (!currentEvent) return;
    peopleSection.hidden = false;
    document.querySelector("[data-selected-event-title]").textContent = `${currentEvent.title}: organizers, speakers & volunteers`;
    organizerForm.reset(); volunteerForm.reset(); speakerForm.reset();
    organizerForm.elements.namedItem("event_id").value = eventId;
    volunteerForm.elements.namedItem("event_id").value = eventId;
    speakerForm.elements.namedItem("event_id").value = eventId;
    currentOrganizer = null;
    currentVolunteer = null;
    currentSpeaker = null;
    eventSettingsExists = false;
    document.querySelector("[data-organizer-form-title]").textContent = "Add an organizer";
    document.querySelector("[data-volunteer-form-title]").textContent = "Add a volunteer opportunity";
    document.querySelector("[data-speaker-form-title]").textContent = "Add an event speaker";
    eventSettingsForm.reset();
    eventSettingsForm.elements.namedItem("event_id").value = eventId;
    document.querySelector("[data-event-settings-title]").textContent = `${currentEvent.title}: registration settings`;
    if (!batches.length) {
      const { data } = await sb.from("batches").select("id,name,year").order("year", { ascending: false });
      batches = data || [];
      const select = organizerForm.elements.namedItem("batch_id");
      select.innerHTML = '<option value="">Select batch</option>' + batches.map((batch) => `<option value="${esc(batch.id)}">${esc(batch.name)} ${esc(batch.year)}</option>`).join("");
    }
    await Promise.all([loadOrganizers(eventId), loadVolunteers(eventId), loadEventSpeakers(eventId), loadEventSettings(eventId), loadEventRegistrations(eventId)]);
    peopleSection.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  async function loadOrganizers(eventId) {
    const tbody = document.querySelector("[data-organizers-table]");
    const { data, error } = await sb.from("event_organizers")
      .select("id,full_name,image_url,batch_id,batch_position,volunteer_position,sort_order,batches(name,year)")
      .eq("event_id", eventId).order("sort_order");
    if (error) { tbody.innerHTML = '<tr><td colspan="4" class="muted">Could not load organizers.</td></tr>'; return; }
    tbody.innerHTML = data?.length ? data.map((person) => `
      <tr><td><strong>${esc(person.full_name)}</strong><div class="muted">${esc(person.batches ? `${person.batches.name} ${person.batches.year}` : "")}</div></td>
      <td>${esc(person.batch_position)}</td><td>${esc(person.volunteer_position || "—")}</td>
      <td><div class="toolbar"><button class="btn btn-secondary btn-sm" data-edit-organizer="${esc(person.id)}">Edit</button><button class="btn btn-secondary btn-sm" data-delete-organizer="${esc(person.id)}">Remove</button></div></td></tr>`).join("") : '<tr><td colspan="4" class="muted">No organizers added yet.</td></tr>';
    tbody.querySelectorAll("[data-edit-organizer]").forEach((button) => button.addEventListener("click", () => {
      const person = data.find((row) => row.id === button.dataset.editOrganizer);
      if (!person) return;
      currentOrganizer = person;
      organizerForm.elements.namedItem("id").value = person.id;
      organizerForm.elements.namedItem("event_id").value = eventId;
      organizerForm.elements.namedItem("full_name").value = person.full_name || "";
      organizerForm.elements.namedItem("batch_id").value = person.batch_id || "";
      organizerForm.elements.namedItem("batch_position").value = person.batch_position || "";
      organizerForm.elements.namedItem("volunteer_position").value = person.volunteer_position || "";
      organizerForm.elements.namedItem("image").value = "";
      document.querySelector("[data-organizer-form-title]").textContent = "Edit organizer";
      organizerForm.scrollIntoView({ behavior: "smooth", block: "center" });
    }));
    tbody.querySelectorAll("[data-delete-organizer]").forEach((button) => button.addEventListener("click", async () => {
      if (await invoke("delete", "event_organizers", button.dataset.deleteOrganizer)) loadOrganizers(eventId);
    }));
  }

  organizerForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const id = organizerForm.elements.namedItem("id").value;
    const file = organizerForm.elements.namedItem("image").files[0];
    const button = organizerForm.querySelector('[type="submit"]');
    button.disabled = true;
    try {
      const uploaded = file ? await CCD.uploadPublicMedia(file, "events/organizers", true) : null;
      const batchId = organizerForm.elements.namedItem("batch_id").value;
      const payload = {
        event_id: currentEvent.id,
        full_name: organizerForm.elements.namedItem("full_name").value.trim(),
        image_url: uploaded?.public_url || currentOrganizer?.image_url || null,
        batch_id: batchId || null,
        batch_position: organizerForm.elements.namedItem("batch_position").value.trim(),
        volunteer_position: organizerForm.elements.namedItem("volunteer_position").value.trim() || null,
        sort_order: 0,
      };
      if (await invoke(id ? "update" : "insert", "event_organizers", id, payload)) {
        organizerForm.reset();
        organizerForm.elements.namedItem("event_id").value = currentEvent.id;
        organizerForm.elements.namedItem("id").value = "";
        currentOrganizer = null;
        document.querySelector("[data-organizer-form-title]").textContent = "Add an organizer";
        await loadOrganizers(currentEvent.id);
        notice("Organizer saved.", "success");
      }
    } catch (error) { notice(error.message || "Could not upload the organizer image.", "error"); }
    finally { button.disabled = false; }
  });
  document.querySelector("[data-organizer-reset]").addEventListener("click", () => {
    organizerForm.reset();
    organizerForm.elements.namedItem("event_id").value = currentEvent?.id || "";
    organizerForm.elements.namedItem("id").value = "";
    currentOrganizer = null;
    document.querySelector("[data-organizer-form-title]").textContent = "Add an organizer";
  });

  async function loadVolunteers(eventId) {
    const tbody = document.querySelector("[data-volunteers-table]");
    const { data, error } = await sb.from("event_volunteer_positions")
      .select("id,title,description,slots,status").eq("event_id", eventId).order("created_at", { ascending: false });
    if (error) { tbody.innerHTML = '<tr><td colspan="4" class="muted">Could not load volunteer positions.</td></tr>'; return; }
    tbody.innerHTML = data?.length ? data.map((position) => `
      <tr><td><strong>${esc(position.title)}</strong><div class="muted">${esc(position.description || "")}</div></td>
      <td>${esc(position.slots)}</td><td><span class="status ${esc(position.status)}">${esc(position.status)}</span></td>
      <td><div class="toolbar"><button class="btn btn-secondary btn-sm" data-edit-volunteer="${esc(position.id)}">Edit</button><button class="btn btn-secondary btn-sm" data-delete-volunteer="${esc(position.id)}">Remove</button></div></td></tr>`).join("") : '<tr><td colspan="4" class="muted">No volunteer positions added yet.</td></tr>';
    tbody.querySelectorAll("[data-edit-volunteer]").forEach((button) => button.addEventListener("click", () => {
      currentVolunteer = data.find((row) => row.id === button.dataset.editVolunteer);
      if (!currentVolunteer) return;
      volunteerForm.elements.namedItem("id").value = currentVolunteer.id;
      volunteerForm.elements.namedItem("event_id").value = eventId;
      volunteerForm.elements.namedItem("title").value = currentVolunteer.title || "";
      volunteerForm.elements.namedItem("description").value = currentVolunteer.description || "";
      volunteerForm.elements.namedItem("slots").value = currentVolunteer.slots || 1;
      volunteerForm.elements.namedItem("status").value = currentVolunteer.status || "open";
      document.querySelector("[data-volunteer-form-title]").textContent = "Edit volunteer opportunity";
      volunteerForm.scrollIntoView({ behavior: "smooth", block: "center" });
    }));
    tbody.querySelectorAll("[data-delete-volunteer]").forEach((button) => button.addEventListener("click", async () => {
      if (await invoke("delete", "event_volunteer_positions", button.dataset.deleteVolunteer)) {
        if (currentVolunteer?.id === button.dataset.deleteVolunteer) resetVolunteerForm();
        loadVolunteers(eventId);
      }
    }));
  }

  volunteerForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = volunteerForm.querySelector('[type="submit"]');
    button.disabled = true;
    try {
      const payload = {
        event_id: currentEvent.id,
        title: volunteerForm.elements.namedItem("title").value.trim(),
        description: volunteerForm.elements.namedItem("description").value.trim() || null,
        slots: Number(volunteerForm.elements.namedItem("slots").value),
        status: volunteerForm.elements.namedItem("status").value,
      };
      const id = volunteerForm.elements.namedItem("id").value;
      if (await invoke(id ? "update" : "insert", "event_volunteer_positions", id, payload)) {
        resetVolunteerForm();
        await loadVolunteers(currentEvent.id);
        notice(id ? "Volunteer opportunity updated." : "Volunteer opportunity added.", "success");
      }
    } catch (error) { notice(error.message || "Could not save volunteer opportunity.", "error"); }
    finally { button.disabled = false; }
  });

  function resetVolunteerForm() {
    volunteerForm.reset();
    volunteerForm.elements.namedItem("id").value = "";
    volunteerForm.elements.namedItem("event_id").value = currentEvent?.id || "";
    currentVolunteer = null;
    document.querySelector("[data-volunteer-form-title]").textContent = "Add a volunteer opportunity";
  }
  document.querySelector("[data-volunteer-reset]").addEventListener("click", resetVolunteerForm);

  async function loadEventSpeakers(eventId) {
    const tbody = document.querySelector("[data-speakers-table]");
    const { data, error } = await sb.from("event_speakers")
      .select("id,full_name,title,bio,image_url,sort_order")
      .eq("event_id", eventId).order("sort_order").order("created_at");
    if (error) { tbody.innerHTML = '<tr><td colspan="3" class="muted">Could not load speakers. Apply the homepage and event speakers migration.</td></tr>'; return; }
    eventSpeakers = data || [];
    document.querySelector("[data-speaker-count]").textContent = `${eventSpeakers.length} of 6 speakers added.`;
    tbody.innerHTML = eventSpeakers.length ? eventSpeakers.map((speaker) => `
      <tr><td><strong>${esc(speaker.full_name)}</strong><div class="muted">${esc(speaker.bio || "")}</div></td><td>${esc(speaker.title || "—")}</td>
      <td><div class="toolbar"><button class="btn btn-secondary btn-sm" data-edit-speaker="${esc(speaker.id)}">Edit</button><button class="btn btn-secondary btn-sm" data-delete-speaker="${esc(speaker.id)}">Remove</button></div></td></tr>`).join("") : '<tr><td colspan="3" class="muted">No speakers added yet.</td></tr>';
    const submit = speakerForm.querySelector('[type="submit"]');
    submit.disabled = eventSpeakers.length >= 6 && !currentSpeaker;
    tbody.querySelectorAll("[data-edit-speaker]").forEach((button) => button.addEventListener("click", () => {
      currentSpeaker = eventSpeakers.find((row) => row.id === button.dataset.editSpeaker);
      if (!currentSpeaker) return;
      speakerForm.elements.namedItem("id").value = currentSpeaker.id;
      speakerForm.elements.namedItem("event_id").value = eventId;
      speakerForm.elements.namedItem("full_name").value = currentSpeaker.full_name || "";
      speakerForm.elements.namedItem("title").value = currentSpeaker.title || "";
      speakerForm.elements.namedItem("bio").value = currentSpeaker.bio || "";
      speakerForm.elements.namedItem("image").value = "";
      document.querySelector("[data-speaker-form-title]").textContent = "Edit event speaker";
      submit.disabled = false;
      speakerForm.scrollIntoView({ behavior: "smooth", block: "center" });
    }));
    tbody.querySelectorAll("[data-delete-speaker]").forEach((button) => button.addEventListener("click", async () => {
      if (await invoke("delete", "event_speakers", button.dataset.deleteSpeaker)) {
        if (currentSpeaker?.id === button.dataset.deleteSpeaker) resetSpeakerForm();
        await loadEventSpeakers(eventId);
      }
    }));
  }

  speakerForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const id = speakerForm.elements.namedItem("id").value;
    const file = speakerForm.elements.namedItem("image").files[0];
    const button = speakerForm.querySelector('[type="submit"]');
    button.disabled = true;
    try {
      const uploaded = file ? await CCD.uploadPublicMedia(file, "events/speakers", true) : null;
      const payload = {
        event_id: currentEvent.id,
        full_name: speakerForm.elements.namedItem("full_name").value.trim(),
        title: speakerForm.elements.namedItem("title").value.trim() || null,
        bio: speakerForm.elements.namedItem("bio").value.trim() || null,
        image_url: uploaded?.public_url || currentSpeaker?.image_url || null,
        sort_order: currentSpeaker?.sort_order ?? eventSpeakers.length,
      };
      if (await invoke(id ? "update" : "insert", "event_speakers", id, payload)) {
        resetSpeakerForm();
        await loadEventSpeakers(currentEvent.id);
        notice(id ? "Speaker updated." : "Speaker added.", "success");
      }
    } catch (error) { notice(error.message || "Could not upload the speaker photo.", "error"); }
    finally { button.disabled = false; }
  });

  function resetSpeakerForm() {
    speakerForm.reset();
    speakerForm.elements.namedItem("id").value = "";
    speakerForm.elements.namedItem("event_id").value = currentEvent?.id || "";
    currentSpeaker = null;
    document.querySelector("[data-speaker-form-title]").textContent = "Add an event speaker";
    const submit = speakerForm.querySelector('[type="submit"]');
    submit.disabled = eventSpeakers.length >= 6;
  }
  document.querySelector("[data-speaker-reset]").addEventListener("click", resetSpeakerForm);

  async function loadEventSettings(eventId) {
    const { data, error } = await sb.from("event_private_settings")
      .select("event_id,whatsapp_invite_url").eq("event_id", eventId).maybeSingle();
    if (error) {
      notice("Could not load the private event invite. Apply the homepage and event speakers migration.", "error");
      return;
    }
    eventSettingsExists = !!data;
    eventSettingsForm.elements.namedItem("event_id").value = eventId;
    eventSettingsForm.elements.namedItem("whatsapp_invite_url").value = data?.whatsapp_invite_url || "";
  }

  eventSettingsForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const eventId = eventSettingsForm.elements.namedItem("event_id").value;
    const button = eventSettingsForm.querySelector('[type="submit"]');
    button.disabled = true;
    try {
      const payload = {
        event_id: eventId,
        whatsapp_invite_url: eventSettingsForm.elements.namedItem("whatsapp_invite_url").value.trim(),
      };
      if (await invoke(eventSettingsExists ? "update" : "insert", "event_private_settings", eventId, payload)) {
        eventSettingsExists = true;
        notice("Event registration settings saved.", "success");
      }
    } catch (error) { notice(error.message || "Could not save event registration settings.", "error"); }
    finally { button.disabled = false; }
  });

  async function loadEventRegistrations(eventId) {
    const tbody = document.querySelector("[data-registrations-table]");
    const { data, error } = await sb.from("event_registrations")
      .select("id,full_name,email,phone,registered_at,email_sent_at")
      .eq("event_id", eventId).order("registered_at", { ascending: false }).limit(500);
    if (error) {
      tbody.innerHTML = '<tr><td colspan="5" class="muted">Could not load registrations. Apply the homepage and event speakers migration.</td></tr>';
      return;
    }
    const registrations = data || [];
    document.querySelector("[data-registration-count]").textContent = String(registrations.length);
    tbody.innerHTML = registrations.length ? registrations.map((entry) => `
      <tr><td>${esc(entry.full_name)}</td><td>${esc(entry.email)}</td><td>${esc(entry.phone)}</td>
      <td>${entry.registered_at ? esc(new Date(entry.registered_at).toLocaleString()) : "—"}</td>
      <td><span class="status ${entry.email_sent_at ? "active" : "pending"}">${entry.email_sent_at ? "Sent" : "Pending"}</span></td></tr>`).join("")
      : '<tr><td colspan="5" class="muted">No registrations yet.</td></tr>';
  }

  loadEvents();
})();
