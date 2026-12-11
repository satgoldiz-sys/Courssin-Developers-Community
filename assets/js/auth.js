(function () {
  const CCD = window.CCD;
  const googleIcon = '<svg viewBox="0 0 18 18" aria-hidden="true" focusable="false"><path fill="#EA4335" d="M9 3.48c1.69 0 2.83.73 3.48 1.34l2.54-2.48C13.46.89 11.43 0 9 0 5.48 0 2.44 2.02.96 4.96l2.91 2.26C4.6 5.05 6.62 3.48 9 3.48z"/><path fill="#4285F4" d="M17.64 9.2c0-.74-.06-1.28-.19-1.84H9v3.34h4.96c-.1.83-.64 2.08-1.84 2.92l2.84 2.2c1.7-1.57 2.68-3.88 2.68-6.62z"/><path fill="#FBBC05" d="M3.87 10.78A5.54 5.54 0 0 1 3.58 9c0-.62.11-1.22.29-1.78L.96 4.96A9 9 0 0 0 0 9c0 1.45.35 2.82.96 4.04l2.91-2.26z"/><path fill="#34A853" d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.84-2.2c-.76.53-1.78.9-3.12.9-2.38 0-4.4-1.57-5.12-3.74L.97 13.04C2.45 15.98 5.48 18 9 18z"/></svg>';

  function ensureConfigured(notice) {
    if (CCD.isConfigured()) return true;
    CCD.setNotice(notice, 'Supabase is not configured. Add your public Supabase URL and anon key in assets/js/config.js, enable Google provider in Supabase Auth, and reload.', 'error');
    return false;
  }

  function productionUrl(path) {
    const siteUrl = (window.CCD_CONFIG?.siteUrl || location.origin).replace(/\/+$/, '');
    return `${siteUrl}/${String(path).replace(/^\/+/, '')}`;
  }

  async function explainFunctionError(error) {
    const context = error && error.context;
    let body = null;
    if (context && typeof context.clone === 'function') {
      try { body = await context.clone().json(); } catch { /* non-JSON gateway response */ }
    }
    if (body && typeof body.error === 'string') return body.error;
    const status = context && typeof context.status === 'number' ? context.status : 0;
    if (status === 404) return 'Email sign-in is not enabled yet: the login-lockout Edge Function is not deployed.';
    if (status === 401) return 'The sign-in service rejected this request. Check the login-lockout function deployment and its authentication settings.';
    if (status === 429) return 'Too many sign-in attempts. Please wait before trying again.';
    if (status >= 500) return 'The sign-in service is temporarily unavailable. Check the Supabase Edge Function logs and server secrets.';
    if (!status) return 'Could not reach the sign-in service. Check your connection and confirm the Supabase function is deployed.';
    return error && error.message ? error.message : 'Sign-in failed. Please try again.';
  }

  async function signInWithGoogle(notice, adminPortal = false) {
    const registrationForm = document.querySelector('[data-auth="register"]');
    if (registrationForm && !registrationForm.elements.acceptTerms?.checked) {
      CCD.setNotice(notice, 'Please accept the Terms and Conditions and acknowledge the Privacy Policy before creating your account.', 'error');
      return;
    }
    if (!ensureConfigured(notice)) return;
    const sb = CCD.getSupabase();
    const redirectTo = productionUrl(adminPortal ? 'admin' : 'auth-redirect');
    CCD.setNotice(notice, 'Redirecting to Google...', '');
    const { error } = await sb.auth.signInWithOAuth({ provider: 'google', options: { redirectTo } });
    if (error) CCD.setNotice(notice, error.message, 'error');
  }

  async function finishLogin(sb, userId, adminPortal, notice) {
    const { data: profile, error } = await sb.from('profiles').select('role').eq('id', userId).maybeSingle();
    if (error || !profile) {
      CCD.setNotice(notice, 'Your account was authenticated, but its CCD role could not be verified. Please try again.', 'error');
      return;
    }
    const isAdmin = ['super_admin', 'administrator'].includes(profile.role);
    if (adminPortal && !isAdmin) {
      await sb.auth.signOut();
      CCD.setNotice(notice, 'This account does not have administrator access. Use the member login instead.', 'error');
      return;
    }
    if (!isAdmin) {
      try {
        const draft = JSON.parse(localStorage.getItem('ccd-join-application') || 'null');
        const { data: { user } } = await sb.auth.getUser();
        if (draft && draft.email === String(user?.email || '').toLowerCase()) {
          location.assign(productionUrl('dashboard/membership'));
          return;
        }
      } catch {}
    }
    location.assign(productionUrl(isAdmin ? 'admin' : 'dashboard'));
  }

  async function handleLogin(form, adminPortal = false) {
    const notice = form.querySelector('[data-notice]');
    const lockoutNotice = document.getElementById('lockoutNotice');
    const presetEmail = new URLSearchParams(location.search).get('email');
    if (presetEmail && form.elements.email) form.elements.email.value = presetEmail;
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (lockoutNotice) { lockoutNotice.style.display = 'none'; lockoutNotice.textContent = ''; }
      if (!ensureConfigured(notice)) return;
      const sb = CCD.getSupabase();
      const email = form.email.value.trim();
      const password = form.password.value;
      const submitButton = form.querySelector('[type="submit"]');
      if (submitButton) submitButton.disabled = true;
      CCD.setNotice(notice, 'Signing in...', '');

      // Prefer server-side progressive lockout via Edge Function
      try {
        const { data, error } = await sb.functions.invoke('login-lockout', { body: { email, password } });
        if (!error && data && data.locked) {
          CCD.setNotice(notice, '', '');
          if (lockoutNotice) {
            lockoutNotice.textContent = `Account temporarily locked. Try again in ${data.lockout_remaining_minutes} minute(s).`;
            lockoutNotice.style.display = 'block';
          }
          return;
        }
        if (!error && data && data.access_token) {
          const { error: setErr } = await sb.auth.setSession({
            access_token: data.access_token,
            refresh_token: data.refresh_token
          });
          if (setErr) CCD.setNotice(notice, setErr.message, 'error');
          else await finishLogin(sb, data.user?.id, adminPortal, notice);
          return;
        }
        if (!error && data && data.error) {
          CCD.setNotice(notice, data.error, 'error');
          return;
        }
        if (error) {
          const status = error?.context?.status || 0;
          const msg = error?.message || '';
          const canFallback = status === 404 || (!status && /failed to send a request|failed to fetch|network/i.test(msg));
          if (!canFallback) {
            CCD.setNotice(notice, await explainFunctionError(error), 'error');
            return;
          }
          // Fallback to direct Supabase auth when lockout function is unavailable
          const { data: direct, error: directErr } = await sb.auth.signInWithPassword({ email, password });
          if (directErr) { CCD.setNotice(notice, directErr.message, 'error'); return; }
          if (direct?.session?.user?.id) { await finishLogin(sb, direct.session.user.id, adminPortal, notice); return; }
          CCD.setNotice(notice, 'Sign-in failed. Please try again.', 'error');
          return;
        }
        CCD.setNotice(notice, 'The sign-in service returned an unexpected response. Please try again.', 'error');
      } catch (err) {
        CCD.setNotice(notice, err.message || 'Sign-in failed.', 'error');
      } finally {
        if (submitButton) submitButton.disabled = false;
      }
    });
    const g = form.querySelector('[data-google]');
    if (g) g.addEventListener('click', () => signInWithGoogle(notice, adminPortal));
  }

  async function handleRegister(form) {
    const notice = form.querySelector('[data-notice]');
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!ensureConfigured(notice)) return;
      if (!form.elements.acceptTerms?.checked) return CCD.setNotice(notice, 'Please accept the Terms and Conditions and acknowledge the Privacy Policy.', 'error');
      const fullName = form.fullName.value.trim();
      const email = form.email.value.trim();
      const password = form.password.value;
      const confirm = form.confirmPassword.value;
      if (password !== confirm) return CCD.setNotice(notice, 'Passwords do not match.', 'error');
      if (password.length < 8) return CCD.setNotice(notice, 'Password must be at least 8 characters.', 'error');
      const sb = CCD.getSupabase();
      CCD.setNotice(notice, 'Creating your account...', '');
      const redirectTo = productionUrl('login');
      const { data, error } = await sb.auth.signUp({
        email, password,
        options: { data: { full_name: fullName }, emailRedirectTo: redirectTo }
      });
      if (error) return CCD.setNotice(notice, error.message, 'error');
      if (data && data.user && !data.session) {
        CCD.setNotice(notice, 'Account created. Check your email to verify your address, then log in to complete membership registration.', 'success');
        form.reset();
      } else if (data && data.session) {
        location.href = productionUrl('dashboard');
      }
    });
    const g = form.querySelector('[data-google]');
    if (g) g.addEventListener('click', () => signInWithGoogle(notice));
  }

  function mountGoogleButtons() {
    document.querySelectorAll('[data-google]').forEach((btn) => {
      if (btn.dataset.ready) return;
      btn.dataset.ready = '1';
      btn.innerHTML = googleIcon + '<span>' + (btn.dataset.label || 'Continue with Google') + '</span>';
    });
  }

  document.addEventListener('DOMContentLoaded', () => {
    if (!window.CCD) return;
    mountGoogleButtons();
    const login = document.querySelector('[data-auth="login"]');
    const adminLogin = document.querySelector('[data-auth="admin-login"]');
    const register = document.querySelector('[data-auth="register"]');
    if (login) handleLogin(login);
    if (adminLogin) {
      handleLogin(adminLogin, true);
      const sb = CCD.getSupabase();
      if (sb) sb.auth.getSession().then(async ({ data: { session } }) => {
        if (!session) return;
        const { data: profile, error } = await sb.from('profiles').select('role').eq('id', session.user.id).maybeSingle();
        if (!error && profile) {
          const isAdmin = ['super_admin', 'administrator'].includes(profile.role);
          location.replace(CCD.getBase() + (isAdmin ? 'admin' : 'dashboard'));
        }
      });
    }
    if (register) handleRegister(register);
  });
})();
