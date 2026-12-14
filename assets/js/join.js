(function () {
  const CCD = window.CCD;
  const DRAFT_KEY = 'ccd-join-application';

  function safeInviteUrl(value) {
    try {
      const url = new URL(value);
      return url.protocol === 'https:' && url.hostname === 'chat.whatsapp.com' ? url.href : '';
    } catch {
      return '';
    }
  }

  function productionUrl(path) {
    const siteUrl = (window.CCD_CONFIG?.siteUrl || location.origin).replace(/\/+$/, '');
    return `${siteUrl}/${String(path).replace(/^\/+/, '')}`;
  }

  function setNotice(notice, message, type) {
    CCD.setNotice(notice, message, type);
  }

  function readApplication(form) {
    const student = form.elements.employment_status.value === 'student';
    return {
      email: form.elements.email.value.trim().toLowerCase(),
      fullName: form.elements.fullName.value.trim(),
      batch_id: form.elements.batch_id.value,
      category: form.elements.category.value,
      employment_status: form.elements.employment_status.value,
      institution_type: student ? form.elements.institution_type.value : '',
      institution_name: student ? form.elements.institution_name.value.trim() : '',
      institution_country: student ? form.elements.institution_country.value.trim() : '',
      study_year: student ? form.elements.study_year.value : '',
      preferred_dev_category: form.elements.preferred_dev_category.value.trim(),
      technologies: form.elements.technologies.value.trim(),
      areas_of_interest: form.elements.areas_of_interest.value.trim(),
      why_join: form.elements.why_join.value.trim(),
      teamwork_experience: form.elements.teamwork_experience.value,
      availability: form.elements.availability.value,
      terms_accepted: true
    };
  }

  function showLoginLink(notice, email) {
    const link = document.createElement('a');
    link.className = 'btn btn-secondary btn-sm';
    link.href = `login.html?email=${encodeURIComponent(email)}`;
    link.textContent = 'Log in to finish application';
    notice.appendChild(document.createElement('br'));
    notice.appendChild(link);
  }

  async function submitApplication(sb, application, notice, button) {
    setNotice(notice, 'Submitting your batch application...', '');
    button.disabled = true;
    const { data, error } = await sb.rpc('register_batch_membership', {
      p_batch_id: application.batch_id,
      p_category: application.category,
      p_preferred_dev_category: application.preferred_dev_category || null,
      p_technologies: application.technologies || null,
      p_areas_of_interest: application.areas_of_interest || null,
      p_why_join: application.why_join,
      p_teamwork_experience: application.teamwork_experience || null,
      p_availability: application.availability || null,
      p_terms_accepted: application.terms_accepted,
      p_employment_status: application.employment_status,
      p_institution_type: application.institution_type || null,
      p_institution_name: application.institution_name || null,
      p_institution_country: application.institution_country || null,
      p_study_year: application.study_year || null
    });
    if (error) {
      const message = error.message || 'Application could not be submitted. Please try again.';
      if (/duplicate key/i.test(message)) {
        localStorage.removeItem(DRAFT_KEY);
        setNotice(notice, 'You have already applied to this batch. Log in to view your membership.', 'error');
      } else if (/registration is closed/i.test(message)) {
        setNotice(notice, 'Registration for this batch has closed. Select another open batch.', 'error');
      } else {
        setNotice(notice, message, 'error');
      }
      button.disabled = false;
      return;
    }
    if (data?.status === 'full') {
      setNotice(notice, `This batch has reached its ${data.capacity}-member capacity. Choose another open batch.`, 'error');
      button.disabled = false;
      return;
    }
    if (!data?.membership_id || data.status !== 'active') {
      setNotice(notice, 'Your application could not be completed. Please try again.', 'error');
      button.disabled = false;
      return;
    }

    localStorage.removeItem(DRAFT_KEY);
    try { await sb.functions.invoke('registration-email', { body: { membership_id: data.membership_id } }); } catch {}
    let inviteData;
    try {
      const response = await sb.functions.invoke('membership', { body: { batch_id: application.batch_id } });
      inviteData = response.data;
    } catch {}
    const inviteUrl = safeInviteUrl(inviteData?.whatsapp_invite_url || '');
    setNotice(notice, inviteUrl
      ? 'Your application is active. Join your batch WhatsApp group now; you can log in later with the same email and password.'
      : 'Your application is active. The WhatsApp invite will also be available in your dashboard notifications.', 'success');
    if (inviteUrl) {
      const link = document.createElement('a');
      link.className = 'btn btn-primary btn-sm';
      link.href = inviteUrl;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = 'Join WhatsApp group';
      notice.appendChild(document.createElement('br'));
      notice.appendChild(link);
    }
    button.textContent = 'Application submitted';
  }

  async function start() {
    const form = document.querySelector('[data-join-form]');
    if (!form) return;
    if (!CCD?.isConfigured()) {
      form.addEventListener('submit', event => {
        event.preventDefault();
        CCD?.setNotice(form.querySelector('[data-notice]'), 'Supabase is not configured. Add the public URL and anon key in assets/js/config.js, then reload.', 'error');
      });
      return;
    }
    const sb = CCD.getSupabase();
    const notice = form.querySelector('[data-notice]');
    const submitButton = form.querySelector('[type="submit"]');
    const employment = form.elements.employment_status;
    const studentFields = [...form.querySelectorAll('.student-join-field')];

    function updateStudentFields() {
      const isStudent = employment.value === 'student';
      studentFields.forEach(field => {
        field.hidden = !isStudent;
        field.querySelectorAll('input,select').forEach(input => { input.required = isStudent; });
      });
    }
    employment.addEventListener('change', updateStudentFields);
    updateStudentFields();

    const { data: batches, error: batchError } = await sb.from('batches')
      .select('id,name,year,status,is_registration_open')
      .order('year', { ascending: false })
      .order('name');
    const batchSelect = form.elements.batch_id;
    const availableBatches = (batches || []).filter(batch => batch.is_registration_open === true || batch.status === 'active');
    batchSelect.replaceChildren(new Option(batchError ? 'Batches could not load' : 'Select an available batch', ''));
    availableBatches.forEach(batch => {
      const state = batch.status === 'active' ? 'Active' : 'Registration open';
      batchSelect.add(new Option(`${batch.name} ${batch.year} - ${state}`, batch.id));
    });
    if (!availableBatches.length && !batchError) batchSelect.replaceChildren(new Option('No available batches right now', ''));
    if (batchError) setNotice(notice, 'Open batches could not load. Please reload or contact CCD.', 'error');

    const { data: { session } } = await sb.auth.getSession();
    if (session?.user) {
      form.elements.email.value = session.user.email || '';
      form.elements.email.readOnly = true;
      form.elements.fullName.value = session.user.user_metadata?.full_name || '';
      form.elements.fullName.readOnly = !!form.elements.fullName.value;
      form.querySelectorAll('[data-account-field]').forEach(field => { field.hidden = true; });
      form.querySelectorAll('[data-account-field] input').forEach(input => { input.required = false; input.disabled = true; });
    }

    form.addEventListener('submit', async event => {
      event.preventDefault();
      try {
        if (!form.reportValidity()) return;
        const application = readApplication(form);
        if (!application.batch_id) return setNotice(notice, 'Select an open batch.', 'error');
        const password = form.elements.password.value;
        if (!session && password !== form.elements.confirmPassword.value) return setNotice(notice, 'Passwords do not match.', 'error');
        if (!session && password.length < 8) return setNotice(notice, 'Password must be at least 8 characters.', 'error');

        if (session?.user) {
          await submitApplication(sb, application, notice, submitButton);
          return;
        }

        localStorage.setItem(DRAFT_KEY, JSON.stringify(application));
        submitButton.disabled = true;
        setNotice(notice, 'Creating your account...', '');
        const { data, error } = await sb.auth.signUp({
          email: application.email,
          password,
          options: {
            data: { full_name: application.fullName },
            emailRedirectTo: productionUrl('login')
          }
        });
        if (error) {
          setNotice(notice, error.message, 'error');
          showLoginLink(notice, application.email);
          submitButton.disabled = false;
          return;
        }
        if (data?.session) {
          await submitApplication(sb, application, notice, submitButton);
          return;
        }
        setNotice(notice, 'Your account is created. Verify your email, then log in with the same email and password to submit your saved batch application and get the WhatsApp invite.', 'success');
        showLoginLink(notice, application.email);
        submitButton.disabled = false;
      } catch (error) {
        setNotice(notice, error?.message || 'The application could not be submitted. Please try again.', 'error');
        submitButton.disabled = false;
      }
    });
  }

  document.addEventListener('DOMContentLoaded', () => {
    start().catch(error => {
      const notice = document.querySelector('[data-join-form] [data-notice]');
      if (notice) CCD.setNotice(notice, error?.message || 'The application form could not load. Please reload and try again.', 'error');
    });
  });
})();