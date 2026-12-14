(async function () {
  const CCD = window.CCD;
  const A = CCD?.admin;
  if (!A?.requireSession) return;
  const session = await A.requireSession();
  if (!session) return;
  const sb = A.sb();
  const esc = A.esc || ((value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char])));
  const emailForm = document.querySelector("[data-system-email-form]");
  const filterForm = document.querySelector("[data-audit-filters]");
  const previewButton = document.querySelector("[data-preview-email]");
  const sendButton = document.querySelector("[data-send-email]");
  const previewCount = document.querySelector("[data-email-preview-count]");
  const auditBody = document.querySelector("[data-audit-table]");
  let confirmedAudience = "";
  let confirmedCount = 0;
  let visibleAuditRows = [];

  function notice(message, type = "") {
    A.setNotice(document.querySelector("[data-dashboard-notice]"), message, type);
  }

  async function invoke(body) {
    const { data, error } = await sb.functions.invoke("admin-secure", { body });
    if (error || data?.error) {
      let message = data?.error || error?.message || "The request could not be completed.";
      try { message = (await error.context.clone().json()).error || message; } catch {}
      throw new Error(message);
    }
    return data;
  }

  function clearRecipientPreview() {
    confirmedAudience = "";
    confirmedCount = 0;
    previewCount.textContent = "";
    sendButton.disabled = true;
  }

  previewButton.addEventListener("click", async () => {
    previewButton.disabled = true;
    clearRecipientPreview();
    previewCount.textContent = "Counting recipients…";
    try {
      const audience = emailForm.elements.namedItem("audience").value;
      const result = await invoke({ action: "preview-system-email", audience });
      confirmedAudience = audience;
      confirmedCount = Number(result.recipient_count) || 0;
      previewCount.textContent = `${confirmedCount} user${confirmedCount === 1 ? "" : "s"} will receive this email.`;
      sendButton.disabled = confirmedCount === 0;
    } catch (error) {
      previewCount.textContent = "";
      notice(error.message || "Recipient count could not be loaded.", "error");
    } finally { previewButton.disabled = false; }
  });

  emailForm.elements.namedItem("audience").addEventListener("change", clearRecipientPreview);
  emailForm.addEventListener("input", (event) => {
    if (event.target.name === "subject" || event.target.name === "message") clearRecipientPreview();
  });
  emailForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!emailForm.reportValidity()) return;
    const audience = emailForm.elements.namedItem("audience").value;
    if (!confirmedCount || audience !== confirmedAudience) {
      notice("Preview the recipients before sending.", "error");
      return;
    }
    if (!window.confirm(`Send this email to ${confirmedCount} system user${confirmedCount === 1 ? "" : "s"}?`)) return;
    sendButton.disabled = true;
    previewButton.disabled = true;
    notice("Sending system email…");
    try {
      const result = await invoke({
        action: "send-system-email",
        audience,
        subject: emailForm.elements.namedItem("subject").value.trim(),
        message: emailForm.elements.namedItem("message").value.trim(),
      });
      notice(result.message || `Email sent to ${result.sent_count} users.`, result.ok ? "success" : "error");
      emailForm.elements.namedItem("subject").value = "";
      emailForm.elements.namedItem("message").value = "";
      clearRecipientPreview();
      await loadAudit();
    } catch (error) { notice(error.message || "System email could not be sent.", "error"); }
    finally { previewButton.disabled = false; sendButton.disabled = !confirmedCount; }
  });

  function rangeDate(value, endOfDay = false) {
    if (!value) return "";
    return new Date(`${value}T${endOfDay ? "23:59:59.999" : "00:00:00.000"}Z`).toISOString();
  }

  async function loadAudit() {
    auditBody.innerHTML = '<tr><td colspan="5" class="muted">Loading audit records…</td></tr>';
    const filters = Object.fromEntries(new FormData(filterForm));
    let query = sb.from("system_audit_log")
      .select("id,actor_user_id,action,resource_type,resource_id,details,created_at")
      .order("created_at", { ascending: false }).limit(1000);
    if (filters.action) query = query.eq("action", filters.action);
    if (filters.from) query = query.gte("created_at", rangeDate(filters.from));
    if (filters.to) query = query.lte("created_at", rangeDate(filters.to, true));
    const { data, error } = await query;
    if (error) {
      auditBody.innerHTML = '<tr><td colspan="5" class="muted">Audit log unavailable. Apply supabase/admin_mail_audit.sql.</td></tr>';
      document.querySelector("[data-audit-count]").textContent = "";
      return;
    }
    const rows = data || [];
    const actorIds = [...new Set(rows.map((row) => row.actor_user_id).filter(Boolean))];
    const { data: profiles } = actorIds.length
      ? await sb.from("profiles").select("id,full_name,email").in("id", actorIds)
      : { data: [] };
    const actors = new Map((profiles || []).map((profile) => [profile.id, profile.full_name || profile.email || "Administrator"]));
    const search = String(filters.search || "").trim().toLowerCase();
    visibleAuditRows = rows.filter((row) => !search || [
      row.action, row.resource_type, row.resource_id, actors.get(row.actor_user_id), JSON.stringify(row.details || {})
    ].some((value) => String(value || "").toLowerCase().includes(search)));
    auditBody.innerHTML = visibleAuditRows.length ? visibleAuditRows.map((row) => `
      <tr><td>${row.created_at ? esc(new Date(row.created_at).toLocaleString()) : "—"}</td>
      <td>${esc(actors.get(row.actor_user_id) || "System")}</td><td>${esc(row.action)}</td>
      <td>${esc(row.resource_type)}${row.resource_id ? `<div class="muted">${esc(row.resource_id)}</div>` : ""}</td>
      <td>${esc(JSON.stringify(row.details || {}))}</td></tr>`).join("")
      : '<tr><td colspan="5" class="muted">No matching audit records.</td></tr>';
    document.querySelector("[data-audit-count]").textContent = `Showing ${visibleAuditRows.length} of ${rows.length} matching records (maximum 1,000 loaded).`;
  }

  filterForm.addEventListener("submit", (event) => { event.preventDefault(); loadAudit(); });
  document.querySelector("[data-export-audit]").addEventListener("click", () => {
    if (!visibleAuditRows.length) return notice("There are no audit records to export.", "error");
    const headers = ["created_at", "actor_user_id", "action", "resource_type", "resource_id", "details"];
    const csvCell = (value) => {
      const text = String(value ?? "");
      const safe = /^[\t\r\n ]*[=+\-@]/.test(text) ? `'${text}` : text;
      return `"${safe.replace(/"/g, '""')}"`;
    };
    const csv = [headers, ...visibleAuditRows.map((row) => headers.map((header) => row[header]))]
      .map((line) => line.map(csvCell).join(",")).join("\r\n");
    const blobUrl = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = blobUrl;
    link.download = `ccd-audit-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(blobUrl);
  });

  loadAudit();
})();
