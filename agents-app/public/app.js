/* Workforce24 Agents — full-stack client (wired to the Teams backend API) */
(() => {
  'use strict';

  /* ------------------------------------------------------------------ */
  /* Helpers                                                             */
  /* ------------------------------------------------------------------ */
  const esc = (s = '') =>
    String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const icon = (name, cls = '') =>
    `<svg class="ic ${cls}" aria-hidden="true" focusable="false"><use href="#i-${name}"></use></svg>`;
  const initials = (s = '') =>
    String(s).split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('') || 'W';

  const FOCUS = [
    { id: 'marketing', label: 'Content & marketing', desc: 'Campaigns, social posts, newsletters', cats: ['Marketing'], ic: 'spark' },
    { id: 'support', label: 'Customer support', desc: 'Tickets, replies, help-center answers', cats: ['Support'], ic: 'chat' },
    { id: 'sales', label: 'Sales outreach', desc: 'Lead follow-ups, cadences, pipeline notes', cats: ['Sales'], ic: 'arrow-up-right' },
    { id: 'engineering', label: 'Engineering & tickets', desc: 'Code pointers, PRs, bug triage', cats: ['Engineering'], ic: 'workflow' },
    { id: 'finance', label: 'Finance & reporting', desc: 'Spend summaries, budgets, reports', cats: ['Finance', 'Data'], ic: 'list' },
    { id: 'ops', label: 'Operations & admin', desc: 'Briefs, project plans, processes', cats: ['Operations', 'Team'], ic: 'apps' },
  ];

  const HOME_PROMPTS = [
    { label: "Draft today's ticket replies", prompt: 'Triage the open support tickets, draft first replies, and flag anything urgent.' },
    { label: "Plan next week's content", prompt: "Plan next week's content calendar and draft the Monday post." },
    { label: 'Give me a daily brief', prompt: "Give me today's ops brief from HubSpot tickets and Slack mentions." },
  ];

  /* Community-style starter playbooks: pre-written asks mapped to catalog agents. */
  const TEMPLATES = [
    {
      id: 'cold-email-sequence',
      title: 'Cold email sequence (Ghostwriter mode)',
      cat: 'Sales',
      roleId: 'email-outreach-writer',
      desc: 'A 5-email cold sequence with subject lines, follow-ups, and a simple send cadence.',
      outcome: '5 emails · subjects · cadence',
      prompt: 'Ghostwriter mode: write a 5-email cold outreach sequence for this offer and audience. Use the Brain for positioning and proof. Give me 2 subject lines per email and keep each email short with one clear ask.',
    },
    {
      id: 'linkedin-authority-week',
      title: 'LinkedIn authority week',
      cat: 'Marketing',
      roleId: 'personal-brand-assistant',
      desc: 'A week of personal-brand posts from one raw idea, call note, or client win.',
      outcome: '5 posts · hooks · CTAs',
      prompt: 'Plan a week of 5 LinkedIn posts from this idea — a call note or client win from the Brain if one fits. For each day give the hook, ready-to-post copy, and a light CTA.',
    },
    {
      id: 'content-repurposing-pack',
      title: 'Content repurposing pack',
      cat: 'Marketing',
      roleId: 'social-media-captioner',
      desc: 'Turn one long post, blog, or video into captions plus short-video scripts.',
      outcome: '5 captions · 3 scripts',
      prompt: 'Repurpose this blog post or video into 5 social captions and 3 short-video scripts. Vary the angle for each piece, lead with a strong hook, and include a clear CTA.',
    },
    {
      id: 'pitch-deck-outline',
      title: 'Pitch deck outline',
      cat: 'Marketing',
      roleId: 'ai-deck-builder',
      desc: 'A 10-slide pitch deck storyline with slide copy and visual notes.',
      outcome: '10 slides · copy · visuals',
      prompt: 'Build a 10-slide pitch deck outline for this offer. Give each slide a headline, 3–5 short bullets, and a visual suggestion. Close with the ask and flag any claim that needs proof.',
    },
    {
      id: 'client-onboarding-sop',
      title: 'Client onboarding SOP',
      cat: 'Operations',
      roleId: 'sop-builder',
      desc: 'A step-by-step client onboarding process your team and VAs can run.',
      outcome: 'SOP · checklist · owners',
      prompt: 'Turn our new-client onboarding into a step-by-step SOP. Include purpose, prerequisites, an owner and done-when check for each step, common pitfalls, and a short checklist for VAs.',
    },
    {
      id: 'lead-magnet-from-post',
      title: 'Lead magnet from a post',
      cat: 'Marketing',
      roleId: 'lead-magnet-helper',
      desc: 'Turn a long post or case study into a checklist, opt-in copy, and ad angles.',
      outcome: 'Magnet outline · opt-in copy · ads',
      prompt: 'Turn this long post into a lead magnet: title, reader promise, outline, and short opt-in page copy. Then give 3 ad angles to promote it.',
    },
    {
      id: 'seo-blog-draft',
      title: 'SEO blog outline + draft',
      cat: 'Marketing',
      roleId: 'blog-writer',
      desc: 'An SEO-aware outline followed by a first draft from a keyword or brief.',
      outcome: 'Outline · 1,500-word draft',
      prompt: 'Write a blog outline for this keyword and then draft the full post in our brand voice. Use concrete examples, keep the intro tight, and finish with a takeaway and CTA.',
    },
    {
      id: 'weekly-content-calendar',
      title: 'Weekly content calendar',
      cat: 'Marketing',
      roleId: 'content-strategist',
      desc: 'Next week’s content calendar across channels with Monday’s post drafted.',
      outcome: 'Calendar · channel mix · draft post',
      prompt: "Plan next week's content calendar across our channels and draft Monday's post. Use the Brain for our voice, offers, and audience.",
    },
    {
      id: 'support-backlog-triage',
      title: 'Support backlog triage',
      cat: 'Support',
      roleId: 'customer-support-specialist',
      desc: 'Triage open tickets, draft first replies, and flag anything urgent.',
      outcome: 'Triage list · reply drafts · flags',
      prompt: 'Triage the open support tickets, draft first replies for the top 5, and flag anything urgent or that needs engineering.',
    },
    {
      id: 'stale-deal-followups',
      title: 'Stale deal follow-ups',
      cat: 'Sales',
      roleId: 'sales-representative',
      desc: 'Specific follow-ups for stalled deals with one concrete next step each.',
      outcome: 'Follow-ups · next steps',
      prompt: 'Write follow-ups for stale deals in our pipeline. Keep each one specific and short, and end with one concrete next step. Never invent pricing or promises.',
    },
  ];

  /* First-run guided tour ("show me how to use it"). */
  const TOUR_STEPS = [
    {
      icon: 'chat',
      eyebrow: 'Step 1 · Talk, don’t prompt',
      title: 'Pick an agent and just describe the job.',
      body: 'Every agent comes with a role, a briefing, and starter prompts, so you can skip prompt gymnastics. Open an agent, tap a suggested prompt, or hand it a task from Home.',
      tip: 'Templates has ready-made asks for cold email, LinkedIn posts, pitch decks, SOPs, and more.',
    },
    {
      icon: 'settings',
      eyebrow: 'Step 2 · Briefings you control',
      title: 'Edit any agent’s briefing in one click.',
      body: 'Each helper stores its own context and rules. Open an agent and choose Edit briefing to change its voice, what it should always do, and what to avoid — changes apply from the next reply.',
      tip: 'Briefings are per agent; the shared Brain is for facts every agent should know.',
    },
    {
      icon: 'brain',
      eyebrow: 'Step 3 · One shared Brain',
      title: 'Teach the Brain once; every agent reads it.',
      body: 'Add your brand voice, offers, clients, proof, and processes to the Brain. Every agent reads it before replying, and you can add private notes for a single agent.',
      tip: 'Start with 3–5 Brain notes: voice, ideal customer, core offer, and proof.',
    },
    {
      icon: 'apps',
      eyebrow: 'Step 4 · Connect only what it needs',
      title: 'Grant apps agent by agent.',
      body: 'Apps let an agent act — read tickets, search code, browse pages, or create files. Connect tools on the Apps page, then toggle exactly which ones each agent can use.',
      tip: 'An agent with no apps still works — it just relies on you and the Brain.',
    },
    {
      icon: 'bolt',
      eyebrow: 'Step 5 · Put it on autopilot',
      title: 'Turn recurring work into an automation.',
      body: 'Schedule an agent to run a prompt on a cadence — like a weekday morning brief or content plan — from Automations. Any automation can also be run on demand.',
      tip: 'Reuse your best asks from Templates to build repeatable playbooks.',
    },
  ];

  const VIEW_TITLES = {
    home: 'Home', chat: 'Chat', brain: 'Brain', templates: 'Templates', automations: 'Automations',
    apps: 'Apps', marketplace: 'Marketplace', billing: 'Billing', settings: 'Settings',
  };

  const AGENT_CATEGORIES = ['Marketing', 'Support', 'Sales', 'Engineering', 'Finance', 'Operations', 'Data', 'Team'];
  const AGENT_TONES = ['clay', 'sky', 'sage', 'violet', 'rose', 'sand', 'teal', 'stone', 'plum', 'slate'];
  const FOCUS_CATEGORY = {
    marketing: 'Marketing', support: 'Support', sales: 'Sales',
    engineering: 'Engineering', finance: 'Finance', ops: 'Operations',
  };

  const authModeFromPath = () => {
    const path = String(location.pathname || '/').replace(/\/+$/, '') || '/';
    return path === '/login' ? 'login' : 'register';
  };

  const BILLING_INTERVALS = ['monthly', 'quarterly', 'annual'];
  const BILLING_INTERVAL_LABELS = { monthly: 'Monthly', quarterly: 'Quarterly', annual: 'Annual' };
  const intervalLabel = (interval) => BILLING_INTERVAL_LABELS[interval] || 'Monthly';

  const signupPlanFromUrl = () => {
    const params = new URLSearchParams(location.search || '');
    const plan = String(params.get('plan') || '').toLowerCase();
    const interval = String(params.get('interval') || '').toLowerCase();
    return {
      // One plan; retired tier ids from old links resolve to it.
      plan: ['agents', 'starter', 'pro', 'scale'].includes(plan) ? 'agents' : '',
      // Annual billing is the default; quarterly and monthly are explicit choices.
      interval: BILLING_INTERVALS.includes(interval) ? interval : 'annual',
    };
  };

  function currentBillingInterval() {
    return BILLING_INTERVALS.includes(state.billingInterval) ? state.billingInterval : 'annual';
  }

  const state = {
    screen: 'loading',
    user: null,
    workspace: null,
    teamsUrl: '',
    workforceUrl: '',
    view: 'home',
    activeAgent: null,
    authMode: authModeFromPath(),
    authError: '',
    authPending: false,
    onboardStep: 1,
    focus: 'marketing',
    onboardAgents: [],
    onboardCustomAgents: [],
    onboardApps: {},
    onboardBusy: false,
    marketCat: 'All',
    templateCat: 'All',
    drafts: {},
    chats: {},
    chatLoading: {},
    modal: null,
    pendingChat: null,
    busy: { chat: null, aut: null, hire: null },
    sidebarOpen: false,
    focusComposer: false,
    refreshTimer: 0,
    appSecrets: {},
    billingInterval: signupPlanFromUrl().interval,
    pendingPlan: signupPlanFromUrl().plan,
    billingBusy: null,
  };

  let integrationRegistry = null;
  let integrationRegistryPromise = null;

  const ws = () => state.workspace;
  const rosterList = () => (ws() && ws().roster) || [];
  const rosterById = (id) => rosterList().find((a) => a.id === id) || null;
  const hiredById = (id) => ((ws() && ws().agents) || []).find((a) => a.id === id) || null;
  const appCatalog = () => (ws() && ws().apps) || [];
  const appById = (id) => appCatalog().find((a) => a.id === id) || null;
  const agentLabel = (id) => (hiredById(id) || rosterById(id) || { name: id }).name;
  const teamsUrl = () => state.teamsUrl || '';
  // Every "Upgrade to Teams" CTA opens the reasons modal, which then sends
  // users to the Workforce24 Teams app — cloud-hosted or run locally.
  function teamsLinkHtml(label, cls = 'link-btn', reason = '') {
    if (!teamsUrl()) return '';
    return `<button type="button" class="${cls}" data-action="upgrade-open"${reason ? ` data-reason="${esc(reason)}"` : ''}>${esc(label)} ${icon('arrow-up-right')}</button>`;
  }

  /* ------------------------------------------------------------------ */
  /* Formatting                                                          */
  /* ------------------------------------------------------------------ */
  function formatInline(s) {
    return esc(s)
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/`([^`]+?)`/g, '<code>$1</code>')
      .replace(/\*([^*\s][^*]*?)\*/g, '<em>$1</em>');
  }

  function formatText(text) {
    const raw = String(text || '');
    const blocks = raw.split(/```/);
    let html = '';
    blocks.forEach((block, blockIndex) => {
      if (blockIndex % 2 === 1) {
        // fenced code block
        const lines = block.replace(/^\n+/, '').replace(/\n+$/, '').split('\n');
        const firstLine = lines[0] && !/\s/.test(lines[0]) && lines[0].length < 18 ? lines[0] : null;
        const body = firstLine ? lines.slice(1).join('\n') : lines.join('\n');
        html += `<pre class="code-block">${esc(body)}</pre>`;
        return;
      }
      const lines = block.split('\n');
      let list = [];
      let ordered = [];
      const flush = () => {
        if (list.length) {
          html += '<ul>' + list.map((i) => `<li>${formatInline(i)}</li>`).join('') + '</ul>';
          list = [];
        }
        if (ordered.length) {
          html += '<ol>' + ordered.map((i) => `<li>${formatInline(i)}</li>`).join('') + '</ol>';
          ordered = [];
        }
      };
      for (const line of lines) {
        if (line.startsWith('- ') || line.startsWith('* ')) {
          if (ordered.length) flush();
          list.push(line.slice(2));
        } else if (/^\d+\.\s+/.test(line)) {
          if (list.length) flush();
          ordered.push(line.replace(/^\d+\.\s+/, ''));
        } else if (line.startsWith('### ')) {
          flush();
          html += `<h4>${formatInline(line.slice(4))}</h4>`;
        } else if (line.startsWith('## ')) {
          flush();
          html += `<h4>${formatInline(line.slice(3))}</h4>`;
        } else if (line.startsWith('# ')) {
          flush();
          html += `<h4>${formatInline(line.slice(2))}</h4>`;
        } else if (line.trim() === '') {
          flush();
        } else {
          flush();
          html += `<p>${formatInline(line)}</p>`;
        }
      }
      flush();
    });
    return html;
  }

  function userBubble(text) {
    return formatInline(String(text || '')).replace(/\n/g, '<br>');
  }

  function timeUntil(iso) {
    if (!iso) return '';
    const then = new Date(iso).getTime();
    if (!Number.isFinite(then)) return '';
    const diff = then - Date.now();
    if (diff <= 45e3) return 'due now';
    if (diff < 3_600_000) return `in ${Math.max(1, Math.round(diff / 60_000))}m`;
    if (diff < 86_400_000) return `in ${Math.round(diff / 3_600_000)}h`;
    return `in ${Math.round(diff / 86_400_000)}d`;
  }

  function timeAgo(iso) {
    if (!iso) return '';
    const then = new Date(iso).getTime();
    if (!Number.isFinite(then)) return '';
    const diff = Date.now() - then;
    if (diff < 45e3) return 'Just now';
    if (diff < 3_600_000) return `${Math.max(1, Math.round(diff / 60_000))}m ago`;
    if (diff < 86_400_000) return `${Math.round(diff / 3_600_000)}h ago`;
    if (diff < 7 * 86_400_000) return `${Math.round(diff / 86_400_000)}d ago`;
    return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  }

  function formatDuration(ms) {
    if (ms == null || !Number.isFinite(Number(ms))) return '—';
    const n = Number(ms);
    if (n < 1000) return `${Math.round(n)}ms`;
    if (n < 60_000) return `${(n / 1000).toFixed(1)}s`;
    return `${Math.floor(n / 60_000)}m ${Math.round((n % 60_000) / 1000)}s`;
  }

  function formatNumber(n) {
    return Number(n || 0).toLocaleString('en-US');
  }

  function humanizeStatus(status) {
    const s = String(status || '').toLowerCase();
    if (!s) return 'Working…';
    if (s.includes('tool')) return 'Using connected apps…';
    if (s.includes('think') || s.includes('reason')) return 'Thinking…';
    if (s.includes('start') || s.includes('queue')) return 'Getting started…';
    if (s.includes('stream') || s.includes('generat')) return 'Writing…';
    return s.charAt(0).toUpperCase() + s.slice(1) + '…';
  }

  /* ------------------------------------------------------------------ */
  /* API                                                                 */
  /* ------------------------------------------------------------------ */
  async function api(path, opts = {}) {
    const init = {
      method: opts.method || (opts.body !== undefined ? 'POST' : 'GET'),
      credentials: 'same-origin',
      headers: { accept: 'application/json' },
    };
    if (opts.body !== undefined) {
      init.headers['content-type'] = 'application/json';
      init.body = typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body);
    }
    const res = await fetch(path, init);
    let payload = null;
    try {
      payload = await res.json();
    } catch {
      payload = null;
    }
    if (res.status === 401 && !path.startsWith('/api/auth/')) {
      state.user = null;
      state.workspace = null;
      state.screen = 'auth';
      render();
    }
    if (!res.ok) {
      const err = new Error((payload && payload.error) || `Request failed (${res.status})`);
      err.status = res.status;
      err.code = payload && payload.code;
      throw err;
    }
    return payload || {};
  }

  async function postSse(path, body, handlers) {
    const res = await fetch(path, {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'content-type': 'application/json',
        accept: 'text/event-stream',
      },
      body: JSON.stringify(body || {}),
    });
    if (!res.ok) {
      let payload = null;
      try {
        payload = await res.json();
      } catch {
        payload = null;
      }
      const err = new Error((payload && payload.error) || `Request failed (${res.status})`);
      err.status = res.status;
      err.code = payload && payload.code;
      throw err;
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let idx;
      while ((idx = buffer.indexOf('\n\n')) >= 0) {
        const raw = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 2);
        let eventName = 'message';
        const dataLines = [];
        for (const line of raw.split('\n')) {
          if (line.startsWith('event:')) eventName = line.slice(6).trim();
          else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
        }
        if (!dataLines.length) continue;
        let payload;
        try {
          payload = JSON.parse(dataLines.join('\n'));
        } catch {
          payload = null;
        }
        if (payload && handlers[eventName]) handlers[eventName](payload);
      }
    }
  }

  /* ------------------------------------------------------------------ */
  /* Toasts & scheduled render                                           */
  /* ------------------------------------------------------------------ */
  /* ------------------------------------------------------------------ */
  /* App configuration (shared Teams integration registry)              */
  /* ------------------------------------------------------------------ */
  function loadIntegrationRegistry() {
    if (integrationRegistry) return Promise.resolve(integrationRegistry);
    if (!integrationRegistryPromise) {
      integrationRegistryPromise = import('/core/integration-registry.js')
        .then(async (mod) => {
          await mod.initIntegrationRegistry({
            api: (path, opts = {}) => api(path, opts),
            toast: (msg) => toast(msg),
            copyText: (text) => {
              if (!navigator.clipboard) return Promise.reject(new Error('Clipboard unavailable'));
              return navigator.clipboard.writeText(text);
            },
            skillDisplayName: (app) => (app && (app.name || app.id)) || '',
            getTeamId: () => (ws() ? ws().id : null),
            getActiveMemberId: () => state.activeAgent || null,
            isWorkspaceAppAvailable: () => false,
          });
          integrationRegistry = mod;
          return mod;
        })
        .catch((err) => {
          console.warn('[agents] integrations failed to load:', err);
          integrationRegistryPromise = null;
          return null;
        });
    }
    return integrationRegistryPromise;
  }

  async function loadAppSecrets() {
    try {
      const res = await api('/api/workspace/app-secrets');
      state.appSecrets = res.secrets || {};
    } catch (err) {
      console.warn('[agents] app secrets failed to load:', err);
    }
  }

  // Agents has no per-member app credential editor; these apps need workspace defaults.
  const AGENTS_REQUIRED_SECRETS = {
    github: ['GITHUB_TOKEN'],
    ftp: ['FTP_HOST', 'FTP_USER', 'FTP_PASSWORD'],
  };

  function appNeedsSetup(app) {
    if (!app || !app.connected) return false;
    const required = AGENTS_REQUIRED_SECRETS[app.id];
    if (required && required.some((key) => !state.appSecrets[key])) return true;
    if (!integrationRegistry) return false;
    try {
      return (
        integrationRegistry.teamAppNeedsCredentials(app.id) &&
        !integrationRegistry.teamAppConfigured(app.id, state.appSecrets)
      );
    } catch {
      return false;
    }
  }

  // An app is only available to an agent once it is connected AND fully configured.
  function appReadyForAgent(app) {
    return Boolean(app && app.connected && !appNeedsSetup(app));
  }

  function appConfigModalHtml(m) {
    const app = appById(m.appId);
    if (!app) return '';
    const head = `
      <div class="modal-head">
        <div>
          <p class="eyebrow">App configuration</p>
          <h2 id="app-config-title">Configure ${esc(app.name)}</h2>
        </div>
        <button class="icon-btn" type="button" data-action="modal-close" aria-label="Close">${icon('x')}</button>
      </div>`;
    if (!integrationRegistry) {
      return `
      <div class="modal-backdrop">
        <div class="modal-card modal-card--app-config" role="dialog" aria-modal="true" aria-labelledby="app-config-title">
          ${head}
          <p class="modal-sub">Loading ${esc(app.name)} configuration…</p>
        </div>
      </div>`;
    }
    let body = '';
    try {
      body = integrationRegistry.renderTeamAppConfigHtml(app, state.appSecrets);
    } catch (err) {
      body = `<p class="modal-sub">Could not load ${esc(app.name)} configuration: ${esc(err.message || 'unknown error')}</p>`;
    }
    return `
    <div class="modal-backdrop" data-action="modal-backdrop">
      <div class="modal-card modal-card--app-config" role="dialog" aria-modal="true" aria-labelledby="app-config-title">
        ${head}
        <div class="app-config-intro">
          <span class="app-mark tone-${app.tone}">${esc(app.mark)}</span>
          <p class="modal-sub">${esc(app.desc)}${app.connected ? '' : ' · Not connected yet — save credentials, then connect the app.'}</p>
        </div>
        <div class="app-config-host">${body}</div>
      </div>
    </div>`;
  }

  function toast(msg) {
    const root = document.getElementById('toast-root');
    if (!root) return;
    const el = document.createElement('div');
    el.className = 'toast';
    el.innerHTML = `${icon('check')}<span>${esc(msg)}</span>`;
    root.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity .2s';
      setTimeout(() => el.remove(), 220);
    }, 2600);
  }

  function scheduleRender() {
    if (state.refreshTimer) return;
    state.refreshTimer = requestAnimationFrame(() => {
      state.refreshTimer = 0;
      render();
    });
  }

  /* ------------------------------------------------------------------ */
  /* Workspace helpers                                                   */
  /* ------------------------------------------------------------------ */
  function setWorkspace(workspace) {
    if (!workspace) return;
    state.workspace = workspace;
    if (state.activeAgent && !hiredById(state.activeAgent)) {
      state.activeAgent = workspace.agents[0] ? workspace.agents[0].id : null;
    }
  }

  function formatPrice(cents) {
    const whole = Number.isFinite(Number(cents)) ? Math.max(0, Math.round(Number(cents))) : 0;
    return whole % 100 === 0 ? `$${whole / 100}` : `$${(whole / 100).toFixed(2)}`;
  }

  function formatDate(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (!Number.isFinite(d.getTime())) return '';
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  }

  function billingInfo() {
    return (ws() && ws().billing) || null;
  }

  function billingPlanLabel() {
    const b = billingInfo();
    if (!b || !b.subscribed) return 'Free trial';
    return `${b.tier_name} · ${intervalLabel(b.interval)}`;
  }

  function billingSubscriptionSub() {
    const b = billingInfo();
    if (!b) return 'Credits renew monthly';
    if (b.subscribed) {
      return `${intervalLabel(b.interval)} plan · credits renew monthly`;
    }
    if (b.status === 'canceled') return 'Subscription canceled · trial limits apply';
    return 'Free trial credits · choose the plan to keep going';
  }

  function topupPriceLabel(packId) {
    const pack = ((billingInfo() && billingInfo().topups) || []).find((p) => p.id === packId);
    return pack ? formatPrice(pack.price_cents) : '';
  }

  function creditsLeft() {
    return ws() ? Math.max(0, Number(ws().credits) || 0) : 0;
  }

  function creditsAllowance() {
    const b = billingInfo();
    return Math.max(250, Number((b && b.credits_per_month) || 0) || 250);
  }

  function creditsTotal() {
    if (!ws()) return 250;
    return Math.max(creditsAllowance(), creditsLeft());
  }

  function creditsPct() {
    const total = creditsTotal();
    const left = creditsLeft();
    return Math.max(0, Math.min(100, Math.round(((total - left) / total) * 100)));
  }

  function firstName() {
    const name = (state.user && (state.user.name || state.user.username)) || 'there';
    return String(name).split(/\s+/)[0];
  }

  function greeting() {
    const h = new Date().getHours();
    return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
  }

  const creditsCost = () => (ws() && ws().creditCosts) || { agent_chat: 4, automation_run: 8 };

  function defaultAgentAppsFor(roleId) {
    const role = rosterById(roleId);
    if (!role) return [];
    return (role.apps || []).filter((id) => appReadyForAgent(ws().apps.find((a) => a.id === id)));
  }

  function recommendAgents() {
    const roster = rosterList();
    const f = FOCUS.find((x) => x.id === state.focus) || FOCUS[0];
    const first = roster.filter((a) => f.cats.includes(a.category));
    const rest = roster.filter((a) => !f.cats.includes(a.category));
    return [...first, ...rest].slice(0, 6);
  }

  /** Starter prompt chips on Home, tailored to the agents actually hired. */
  function homePromptChips() {
    const chips = [];
    const seen = new Set();
    for (const a of (ws() && ws().agents) || []) {
      const role = rosterById(a.id) || a;
      const prompt = (role.prompts || []).find((p) => String(p || '').trim());
      if (!prompt || seen.has(prompt)) continue;
      seen.add(prompt);
      chips.push({ label: prompt, prompt, agentId: a.id });
      if (chips.length >= 3) break;
    }
    if (chips.length) return chips;
    return HOME_PROMPTS.map((p) => ({ label: p.label, prompt: p.prompt, agentId: '' }));
  }

  function templateById(id) {
    return TEMPLATES.find((t) => t.id === id) || null;
  }

  function templateDefaultAgentValue(tpl) {
    const hired = (ws() && ws().agents) || [];
    const max = (ws() && ws().maxAgents) || 3;
    if (hired.some((a) => a.id === tpl.roleId)) return tpl.roleId;
    if (rosterById(tpl.roleId) && hired.length < max) return `__hire:${tpl.roleId}`;
    return hired[0] ? hired[0].id : '';
  }

  function templateSubmitLabel(agentValue) {
    if (String(agentValue || '').startsWith('__hire:')) {
      const role = rosterById(String(agentValue).slice('__hire:'.length));
      return role ? `Hire ${role.name} & load prompt` : 'Hire & load prompt';
    }
    return 'Load prompt in chat';
  }

  function tourKey() {
    const id = (ws() && ws().id) || 'workspace';
    return `wf24-tour-seen:${id}`;
  }

  function hasSeenTour() {
    try {
      return localStorage.getItem(tourKey()) === '1';
    } catch {
      return false;
    }
  }

  function markTourSeen() {
    try {
      localStorage.setItem(tourKey(), '1');
    } catch {
      /* localStorage unavailable */
    }
  }

  /* ------------------------------------------------------------------ */
  /* Render root                                                         */
  /* ------------------------------------------------------------------ */
  function render() {
    const app = document.getElementById('app');
    if (!app) return;
    if (state.screen === 'loading') app.innerHTML = renderLoading();
    else if (state.screen === 'auth') app.innerHTML = renderAuth();
    else if (state.screen === 'onboarding') app.innerHTML = renderOnboarding();
    else if (state.screen === 'provisioning') app.innerHTML = renderProvisioning();
    else app.innerHTML = renderShell();
    syncDocumentTitle();
    renderModal();
    afterRender();
  }

  function syncDocumentTitle() {
    let title = 'Workforce24 Agents';
    if (state.screen === 'auth') {
      title = `${state.authMode === 'login' ? 'Sign in' : 'Create your workspace'} · Workforce24 Agents`;
    } else if (state.screen === 'onboarding' || state.screen === 'provisioning') {
      title = 'Set up your workspace · Workforce24 Agents';
    } else if (state.screen === 'app') {
      const label = state.view === 'chat' && state.activeAgent
        ? agentLabel(state.activeAgent)
        : (VIEW_TITLES[state.view] || 'Workspace');
      title = `${label} · Workforce24 Agents`;
    }
    if (document.title !== title) document.title = title;
  }

  function renderLoading() {
    return `
    <div class="prov-screen">
      <div class="spinner" aria-hidden="true"></div>
      <p class="eyebrow">Workforce24 Agents</p>
      <h2>Loading your workspace…</h2>
    </div>`;
  }

  /* ------------------------------------------------------------------ */
  /* Auth screen                                                         */
  /* ------------------------------------------------------------------ */
  function renderAuth() {
    const isLogin = state.authMode === 'login';
    const workforceUrl = state.workforceUrl || 'https://workforce24.dev';
    const teamsHref = teamsUrl() || 'https://teams.workforce24.dev';
    return `
    <div class="auth-page">
      <header class="auth-top">
        <div class="auth-top-inner">
          <div class="header-brand">
            <a class="brand" href="${esc(workforceUrl)}" aria-label="Workforce24 home">
              <span class="brand-name">Workforce24</span>
            </a>
            <nav class="product-switch" aria-label="Products">
              <a href="/" aria-current="page">
                <svg class="product-switch-ic" viewBox="0 0 24 24" aria-hidden="true"><use href="#i-spark"></use></svg>
                Agents
              </a>
              <a href="${esc(teamsHref)}">
                <svg class="product-switch-ic" viewBox="0 0 24 24" aria-hidden="true"><use href="#i-users"></use></svg>
                Teams
              </a>
            </nav>
          </div>
          <div class="auth-top-actions">
            <a class="auth-nav-link" href="${esc(workforceUrl)}">← Back to Workforce24</a>
          </div>
        </div>
      </header>

      <main class="auth-main" id="auth-main">
        <div class="auth-grid">
          <section class="auth-aside">
            <p class="auth-eyebrow">Workforce24 Agents · Cloud-hosted</p>
            <p class="auth-aside-title">
              Hire your first AI employee, <em class="accent">live in two minutes</em>.
            </p>
            <p class="auth-aside-copy">
              Pick a named AI employee, connect the apps it should use, and hand over real work.
              It remembers your business from one shared Brain, runs on a schedule, and keeps a
              clean trail of what it did.
            </p>
            <ul class="auth-points">
              <li>
                <span class="auth-point-mark" aria-hidden="true"></span>
                <span><strong>Hire agents, not a blank chat.</strong> Ready-made roles with skills, instructions, and scoped app access.</span>
              </li>
              <li>
                <span class="auth-point-mark" aria-hidden="true"></span>
                <span><strong>One Brain, shared by every agent.</strong> Brand voice, customers, and facts every agent reads before it answers.</span>
              </li>
              <li>
                <span class="auth-point-mark" aria-hidden="true"></span>
                <span><strong>Separate agents, on autopilot.</strong> Hire from the catalog or build your own, then put each agent on a schedule.</span>
              </li>
            </ul>
          </section>

          <section class="auth-card">
            <h1 id="auth-title">${isLogin ? 'Sign in' : 'Create your workspace'}</h1>
            <p class="auth-subtitle">${isLogin
              ? 'Sign in with your Workforce24 account.'
              : 'Start with one AI employee and add more whenever you\'re ready.'}</p>
            <form data-form="auth" novalidate>
              ${isLogin ? '' : `<label class="field"><span>Your name</span><input name="name" type="text" placeholder="Alex Rivera" autocomplete="name" data-draft="auth:name" value="${esc(state.drafts['auth:name'] || '')}" /></label>`}
              <label class="field"><span>Username</span><input name="username" type="text" placeholder="alex" autocomplete="username" autocapitalize="none" required data-draft="auth:username" value="${esc(state.drafts['auth:username'] || '')}" /></label>
              <label class="field"><span>Password</span><input name="password" type="password" placeholder="${isLogin ? 'Your password' : 'At least 12 characters'}" autocomplete="${isLogin ? 'current-password' : 'new-password'}" required /></label>
              ${isLogin ? '' : `<label class="field"><span>Workspace name</span><input name="workspace" type="text" placeholder="Acme Studio" autocomplete="organization" data-draft="auth:workspace" value="${esc(state.drafts['auth:workspace'] || '')}" /></label>`}
              <p class="form-error" id="auth-error" ${state.authError ? '' : 'hidden'}>${esc(state.authError || '')}</p>
              <button class="btn btn-primary btn-block" type="submit" ${state.authPending ? 'disabled' : ''}>${state.authPending ? 'Please wait…' : (isLogin ? 'Sign in' : `Create account ${icon('arrow-right')}`)}</button>
              <div class="auth-divider"><span>or</span></div>
              <button class="btn btn-ghost btn-block" type="button" data-action="auth-switch">${isLogin ? 'Create a new workspace' : 'Sign in instead'}</button>
            </form>
            ${teamsUrl() ? `<p class="auth-fine">Need the Teams plan? ${teamsLinkHtml('See why Teams is worth it', 'link-btn', 'auth')}</p>` : ''}
          </section>
        </div>
      </main>

      <footer class="auth-foot">Cloud-hosted · Nothing to install · Cancel anytime</footer>
    </div>`;
  }

  /* ------------------------------------------------------------------ */
  /* Onboarding                                                          */
  /* ------------------------------------------------------------------ */
  function renderOnboarding() {
    const step = state.onboardStep;
    let body = '';
    if (step === 1) body = onboardStep1();
    else if (step === 2) body = onboardStep2();
    else body = onboardStep3();
    return `
    <div class="ob-screen">
      <header class="ob-top">
        <div class="ob-brand"><span class="ob-brand-name">Workforce24</span><span class="badge">${icon('spark')}Agents</span></div>
        <div class="ob-top-right">
          ${teamsLinkHtml('Want the Teams plan?', 'link-btn', 'onboarding')}
          <button class="link-btn" type="button" data-action="onboard-skip">Skip setup ${icon('arrow-right')}</button>
        </div>
      </header>
      <main class="ob-main">
        <div class="ob-progress">
          <span class="eyebrow">Step ${step} of 3</span>
          <span class="ob-dots" aria-hidden="true">${[1, 2, 3].map((n) => `<i class="${n <= step ? 'is-on' : ''}"></i>`).join('')}</span>
        </div>
        ${body}
      </main>
    </div>`;
  }

  function onboardStep1() {
    return `
    <p class="eyebrow">Welcome to Workforce24 Agents</p>
    <h1 class="ob-title">Let's get your workspace <em>ready</em>.</h1>
    <p class="ob-lede">Tell us where you want to start. We'll suggest the agents and apps that fit your first job.</p>
    <form class="ob-form" data-form="onboard-1">
      <label class="field"><span>Workspace name</span><input name="workspace" type="text" value="${esc(ws().name)}" autocomplete="organization" /></label>
      <fieldset class="ob-fieldset">
        <legend>What should your first agent help with?</legend>
        <div class="focus-grid">
          ${FOCUS.map((f) => `
          <button type="button" class="focus-card ${state.focus === f.id ? 'is-selected' : ''}" data-action="onboard-focus" data-focus="${f.id}" aria-pressed="${state.focus === f.id}">
            <span class="focus-ic">${icon(f.ic)}</span>
            <span class="focus-label">${esc(f.label)}</span>
            <span class="focus-desc">${esc(f.desc)}</span>
          </button>`).join('')}
        </div>
      </fieldset>
      <div class="ob-actions">
        <span></span>
        <button class="btn btn-primary" type="submit" ${state.onboardBusy ? 'disabled' : ''}>Continue ${icon('arrow-right')}</button>
      </div>
    </form>`;
  }

  function onboardStep2() {
    const rec = recommendAgents();
    const count = state.onboardAgents.length;
    const max = ws().maxAgents || 3;
    return `
    <div class="ob-step2-head">
      <div>
        <p class="eyebrow">Hire your first agents</p>
        <h1 class="ob-title">Pick who you're <em>hiring</em> first.</h1>
        <p class="ob-lede">Choose up to ${max} for now. Hire a catalog role or build your own separate agent — each gets its own chat, instructions, and app access, and they all share your Brain.</p>
      </div>
      <button class="btn btn-ghost" type="button" data-action="custom-agent-new">${icon('plus')}Create custom agent</button>
    </div>
    <div class="ob-agent-grid">
      ${state.onboardCustomAgents.map((c, index) => {
        const id = `__custom_${index}`;
        const hired = state.onboardAgents.includes(id);
        return `
        <article class="card ob-agent ob-agent--custom ${hired ? 'is-hired' : ''}">
          <div class="ob-agent-head">
            <span class="avatar avatar--md tone-${c.tone || 'stone'}">${initials(c.name)}</span>
            <div><span class="eyebrow">Custom · ${esc(c.category)}</span><h3>${esc(c.name)}</h3></div>
          </div>
          <p>${esc(c.description || 'Your custom agent')}</p>
          <div class="chips">${(Array.isArray(c.skills) ? c.skills : String(c.skills || '').split(',').map((s) => s.trim()).filter(Boolean)).slice(0, 3).map((s) => `<span class="chip">${esc(s)}</span>`).join('') || '<span class="chip">Custom</span>'}</div>
          <div class="ob-custom-actions">
            <button type="button" class="btn ${hired ? 'btn-soft' : 'btn-primary'} btn-sm" style="flex:1" data-action="onboard-toggle-agent" data-agent="${id}" aria-pressed="${hired}">${hired ? 'Selected — remove' : '+ Select'}</button>
            <button type="button" class="btn btn-ghost btn-sm" data-action="edit-custom-draft" data-index="${index}">Edit</button>
          </div>
        </article>`;
      }).join('')}
      ${rec.map((a) => {
        const hired = state.onboardAgents.includes(a.id);
        return `
        <article class="card ob-agent ${hired ? 'is-hired' : ''}">
          <div class="ob-agent-head">
            <span class="avatar avatar--md tone-${a.tone}">${a.initials}</span>
            <div><span class="eyebrow">${esc(a.category)}</span><h3>${esc(a.name)}</h3></div>
          </div>
          <p>${esc(a.desc)}</p>
          <div class="chips">${a.skills.map((s) => `<span class="chip">${esc(s)}</span>`).join('')}</div>
          <button type="button" class="btn ${hired ? 'btn-soft' : 'btn-primary'} btn-sm btn-block" data-action="onboard-toggle-agent" data-agent="${a.id}" aria-pressed="${hired}">${hired ? 'Hired — remove' : '+ Hire'}</button>
        </article>`;
      }).join('')}
    </div>
    <div class="ob-actions">
      <button class="btn btn-ghost" type="button" data-action="onboard-back">Back</button>
      <span class="ob-count">${count} of ${max} agents selected</span>
      <button class="btn btn-primary" type="button" data-action="onboard-next" ${count ? '' : 'disabled'}>Continue ${icon('arrow-right')}</button>
    </div>`;
  }

  function onboardStep3() {
    return `
    <p class="eyebrow">Connect apps</p>
    <h1 class="ob-title">Give them <em>real tools</em>.</h1>
    <p class="ob-lede">Apps are what let an agent act — read tickets, search code, post to Slack. We've prefilled the most common starting set; toggle anything you don't use.</p>
    <div class="ob-app-grid">
      ${appCatalog().map((app) => {
        const connected = Boolean(state.onboardApps[app.id]);
        return `
        <button type="button" class="ob-app ${connected ? 'is-connected' : ''}" data-action="onboard-toggle-app" data-app="${app.id}" aria-pressed="${connected}">
          <span class="app-mark tone-${app.tone}">${esc(app.mark)}</span>
          <span class="ob-app-info"><strong>${esc(app.name)}</strong><span>${esc(app.category)}</span></span>
          <span class="ob-app-state">${connected ? 'Connected' : 'Connect'}</span>
        </button>`;
      }).join('')}
    </div>
    <p class="ob-note">Each agent only gets the apps you grant it. Credentials are stored encrypted at rest and never written to plain files.</p>
    <div class="ob-actions">
      <button class="btn btn-ghost" type="button" data-action="onboard-back">Back</button>
      <button class="btn btn-primary" type="button" data-action="onboard-finish" ${state.onboardBusy ? 'disabled' : ''}>${state.onboardBusy ? 'Provisioning…' : `Finish setup ${icon('arrow-right')}`}</button>
    </div>`;
  }

  function renderProvisioning() {
    return `
    <div class="prov-screen">
      <div class="spinner" aria-hidden="true"></div>
      <p class="eyebrow">Workforce24 Agents</p>
      <h2>Spinning up your workspace…</h2>
      <p>Hiring your agents, loading Brain, and connecting your apps.</p>
    </div>`;
  }

  /* ------------------------------------------------------------------ */
  /* Shell                                                               */
  /* ------------------------------------------------------------------ */
  function navItem(view, label, icName, opts = {}) {
    const active = state.view === view;
    let tail = '';
    if (opts.beta) tail = '<span class="nav-tail nav-tail--beta">Beta</span>';
    if (opts.count !== undefined && opts.count !== null) tail += `<span class="nav-tail">${opts.count}</span>`;
    return `<button class="nav-item ${active && !opts.skipActive ? 'is-active' : ''}" type="button" data-action="nav" data-view="${view}">
      ${icon(icName)}<span>${esc(label)}</span>${tail}
    </button>`;
  }

  function renderShell() {
    const planLabel = billingPlanLabel();
    const left = creditsLeft();
    const pct = creditsPct();
    const max = ws().maxAgents || 3;
    const activeAgent = state.activeAgent && hiredById(state.activeAgent);
    const viewTitle = state.view === 'chat'
      ? (activeAgent ? activeAgent.name : 'Agent')
      : (VIEW_TITLES[state.view] || 'Home');
    return `
    <div class="app">
      <div class="sidebar-backdrop ${state.sidebarOpen ? 'is-open' : ''}" data-action="close-sidebar" aria-hidden="true"></div>
      <aside class="sidebar ${state.sidebarOpen ? 'is-open' : ''}" aria-label="Workspace navigation">
        <div class="sb-head">
          <div class="sb-brand"><span class="sb-brand-name">Workforce24</span><span class="sb-badge">${icon('spark')}Agents</span></div>
          <button class="icon-btn sb-close" type="button" data-action="close-sidebar" aria-label="Close menu">${icon('x')}</button>
        </div>
        <button class="ws-switch" type="button" data-action="nav" data-view="settings">
          <span class="ws-avatar">${initials(ws().name)}</span>
          <span class="ws-meta"><span class="ws-name">${esc(ws().name)}</span><span class="ws-plan">${planLabel}</span></span>
          ${icon('chevron')}
        </button>
        <nav class="sb-nav">
          <div class="sb-group">
            <div class="nav-item-wrap">${navItem('home', 'Home', 'home')}</div>
            <p class="sb-label">My agents <span>${ws().agents.length} / ${max}</span></p>
            <div class="sb-agents">
              ${ws().agents.map((a) => {
                const active = state.view === 'chat' && state.activeAgent === a.id;
                return `<button class="nav-agent ${active ? 'is-active' : ''}" type="button" data-action="open-agent" data-agent="${a.id}">
                  <span class="avatar avatar--xs tone-${a.tone}">${a.initials}</span><span>${esc(a.name)}</span>
                </button>`;
              }).join('') || '<span class="sb-add-agent" style="pointer-events:none;opacity:.6">No agents yet</span>'}
              <button class="sb-add-agent" type="button" data-action="nav" data-view="marketplace">${icon('plus')}<span>Hire or create an agent</span></button>
            </div>
            ${navItem('brain', 'Brain', 'brain')}
            ${navItem('templates', 'Templates', 'spark')}
            ${navItem('automations', 'Automations', 'bolt')}
            ${navItem('apps', 'Apps', 'apps')}
            ${navItem('billing', 'Billing', 'card')}
            ${navItem('marketplace', 'Marketplace', 'store')}
          </div>
        </nav>
        <div class="sb-foot">
          <div class="sb-credits">
            <div class="sb-credits-top"><span>Credits</span><span>${formatNumber(left)} left</span></div>
            <div class="meter" aria-hidden="true"><span style="width:${pct}%"></span></div>
            <p class="sb-credits-sub">${billingSubscriptionSub()}</p>
            <button class="link-btn sb-credits-link" type="button" data-action="nav" data-view="billing">Manage plan &amp; credits ${icon('arrow-right')}</button>
          </div>
          ${state.teamsUrl ? `
          <button class="sb-upgrade" type="button" data-action="upgrade-open">
            <strong>${icon('workflow')}Upgrade to Teams ${icon('arrow-up-right')}</strong>
            <span>Unlock unlimited agents, Team Leader delegation, multi-step workflows, RBAC &amp; SSO with Teams.</span>
          </button>` : ''}
          <p class="sb-proto">Powered by the Workforce24 backend</p>
        </div>
      </aside>
      <div class="main">
        <header class="topbar">
          <div class="tb-left">
            <button class="icon-btn tb-menu" type="button" data-action="open-sidebar" aria-label="Open menu">${icon('menu')}</button>
            <span class="tb-crumb">${esc(ws().name)} <span class="sep">/</span> <strong>${esc(viewTitle)}</strong></span>
          </div>
          <div class="tb-right">
            <button class="tb-credits" type="button" data-action="nav" data-view="billing" title="Credits and billing">${icon('bolt')}${formatNumber(left)} credits</button>
            ${state.teamsUrl ? `<button class="btn btn-primary btn-sm" type="button" data-action="upgrade-open">Upgrade to Teams ${icon('arrow-up-right')}</button>` : ''}
            <button class="icon-btn" type="button" data-action="tour-open" title="Show me how to use it" aria-label="Take the product tour">${icon('help')}</button>
            <button class="icon-btn" type="button" data-action="theme-toggle" aria-label="Toggle color theme">${icon(document.documentElement.dataset.theme === 'dark' ? 'sun' : 'moon')}</button>
            <button class="icon-btn" type="button" data-action="refresh-workspace" title="Refresh workspace" aria-label="Refresh workspace">${icon('reset')}</button>
          </div>
        </header>
        <main class="view ${state.view === 'chat' ? 'view-chat' : ''}" id="view">
          ${renderView()}
        </main>
      </div>
    </div>`;
  }

  function renderView() {
    const v = state.view;
    if (v === 'chat') return renderChat();
    if (v === 'brain') return renderBrain();
    if (v === 'templates') return renderTemplates();
    if (v === 'automations') return renderAutomations();
    if (v === 'apps') return renderApps();
    if (v === 'marketplace') return renderMarketplace();
    if (v === 'billing') return renderBilling();
    if (v === 'settings') return renderSettings();
    return renderHome();
  }

  /* ------------------------------------------------------------------ */
  /* Home                                                                */
  /* ------------------------------------------------------------------ */
  function renderHome() {
    const on = ws().automations.filter((a) => a.enabled).length;
    const max = ws().maxAgents || 3;
    return `
    <div class="page">
      <header class="page-head">
        <p class="eyebrow">Workspace overview</p>
        <h1 class="page-title">${greeting()}, ${esc(firstName())}. <em>What's next?</em></h1>
        <button class="link-btn home-tour-link" type="button" data-action="tour-open">${icon('help')}Show me how to use it</button>
      </header>

      <form class="card task-composer" data-form="home-task">
        <div class="tc-label">${icon('spark')}Ask an agent</div>
        <div class="tc-row">
          <select name="agentId" class="tc-agent-select" aria-label="Choose an agent">
            ${ws().agents.map((a) => `<option value="${esc(a.id)}">${esc(a.name)}</option>`).join('')}
          </select>
          <input name="task" type="text" placeholder="e.g. Draft three blog ideas from our Brain" autocomplete="off" aria-label="Task for your agent" />
          <button class="btn btn-primary" type="submit">Send ${icon('arrow-right')}</button>
        </div>
        <div class="tc-chips">
          <span>Try</span>
          ${homePromptChips().map((p) => `<button type="button" class="chip chip--btn" data-action="home-prompt" data-agent="${esc(p.agentId)}" data-prompt="${esc(p.prompt)}">${esc(p.label)}</button>`).join('')}
        </div>
      </form>

      <div class="stat-row">
        <div class="card stat"><span class="stat-label">Agents hired</span><span class="stat-val">${ws().agents.length}<small> / ${max}</small></span><span class="stat-sub">Up to ${max} on ${esc(billingPlanLabel())}</span></div>
        <div class="card stat"><span class="stat-label">Credits left</span><span class="stat-val">${creditsLeft()}<small> of ${creditsTotal()}</small></span><span class="stat-sub">${billingInfo() && billingInfo().subscribed ? 'Resets monthly' : 'Free trial credits'}</span></div>
        <div class="card stat"><span class="stat-label">Automations on</span><span class="stat-val">${on}<small> of ${ws().automations.length}</small></span><span class="stat-sub">Run on the workspace scheduler</span></div>
        <div class="card stat"><span class="stat-label">Brain items</span><span class="stat-val">${ws().brain.length}</span><span class="stat-sub">Shared with every agent</span></div>
      </div>

      <div class="home-grid">
        <section class="home-main">
          <div class="sec-head">
            <h2>Your agents</h2>
            <span class="sec-actions">
              <button class="btn btn-ghost btn-sm" type="button" data-action="custom-agent-new">${icon('plus')}Create agent</button>
              <button class="link-btn" type="button" data-action="nav" data-view="marketplace">Browse marketplace ${icon('arrow-right')}</button>
            </span>
          </div>
          <div class="agent-grid">
            ${ws().agents.map((a) => homeAgentCard(a)).join('')}
            <button type="button" class="agent-card--add" data-action="hire-more">
              ${icon('plus')}
              <span>Hire or create an agent</span>
              <span class="agent-meta">${esc(billingPlanLabel())} includes ${max}</span>
            </button>
          </div>
        </section>
        <aside class="home-side">
          <div class="card side-card">
            <div class="sec-head" style="margin-bottom:2px"><h2>Recent activity</h2></div>
            <ul class="activity-list">
              ${ws().activity.slice(0, 6).map((a) => `<li><span class="act-dot" aria-hidden="true"></span><span>${esc(a.text)}<span class="act-time">${esc(timeAgo(a.at))}</span></span></li>`).join('')
                || '<li><span class="act-dot" aria-hidden="true"></span><span>Nothing yet — start a chat or run an automation.<span class="act-time">Now</span></span></li>'}
            </ul>
          </div>
          <div class="card promo-card">
            <p class="eyebrow">Upgrade to the Teams plan</p>
            <h3>Let your agents work as a team.</h3>
            <p>Workforce24 Teams is cloud-hosted or can run locally on the same account. Give the Team Leader one goal and your whole team coordinates — with workflows, execution trails, and audit built in.</p>
            <ul class="checklist checklist--tight">
              <li>${icon('check')}Team Chat delegation via the Team Leader</li>
              <li>${icon('check')}Unlimited agents &amp; team members</li>
              <li>${icon('check')}Multi-step workflows + execution trails</li>
              <li>${icon('check')}RBAC, SSO, 2FA &amp; passkeys</li>
            </ul>
            ${state.teamsUrl ? `<button class="btn btn-primary btn-sm btn-block" type="button" data-action="upgrade-open">See reasons to upgrade ${icon('arrow-up-right')}</button>` : ''}
          </div>
        </aside>
      </div>
    </div>`;
  }

  function homeAgentCard(a) {
    const role = rosterById(a.id) || a;
    const assigned = (a.apps || []).filter((id) => appReadyForAgent(appById(id)));
    const meta = assigned.length ? `${assigned.length} app${assigned.length > 1 ? 's' : ''} allowed` : 'Brain only';
    return `
    <article class="card agent-card">
      <div class="agent-card-head">
        <span class="avatar avatar--md tone-${role.tone}">${role.initials}</span>
        <div><h3>${esc(role.name)}</h3><span class="agent-role">${esc(role.category)}${a.custom ? ' · Custom' : ''}</span></div>
      </div>
      <p class="agent-blurb">${esc(role.desc)}</p>
      <div class="chips">${role.skills.slice(0, 2).map((s) => `<span class="chip">${esc(s)}</span>`).join('')}</div>
      <div class="agent-card-foot">
        <button class="btn btn-soft btn-sm" type="button" data-action="open-agent" data-agent="${a.id}">Open chat</button>
        <span class="agent-meta">${meta}</span>
      </div>
    </article>`;
  }

  /* ------------------------------------------------------------------ */
  /* Agent chat                                                          */
  /* ------------------------------------------------------------------ */
  function chatIntroHtml(a) {
    const role = rosterById(a.id) || a;
    const prompts = (role.prompts || []).slice(0, 4);
    return `
    <div class="chat-intro">
      <span class="avatar avatar--lg tone-${role.tone}">${role.initials}</span>
      <h2>Hi, I'm your ${esc(role.name)}.</h2>
      <p>${esc(role.desc)}</p>
      ${prompts.length ? `<div class="prompt-chips">
        ${prompts.map((p) => `<button type="button" class="chip chip--btn prompt-chip" data-action="use-prompt" data-agent="${a.id}" data-prompt="${esc(p)}">${esc(p)} ${icon('arrow-right')}</button>`).join('')}
      </div>` : ''}
    </div>`;
  }

  function stepsHtml(steps) {
    if (!steps || !steps.length) return '';
    return `<ul class="steps">${steps.map((s) => `
      <li class="step">
        <span class="step-ic step-ic--${s.kind || 'app'}">${icon(s.kind === 'brain' ? 'brain' : 'plug')}</span>
        <span class="step-text">${esc(s.label)}</span>
        <span class="step-check">${icon('check')}</span>
      </li>`).join('')}</ul>`;
  }

  const TOOL_LABELS = {
    memory_read: 'Reading Brain memory',
    memory_write: 'Saving to Brain memory',
    memory_list: 'Reviewing saved context',
    memory_search: 'Searching Brain memory',
    knowledge_base_list: 'Checking the knowledge base',
    knowledge_base_read: 'Reading the knowledge base',
    web_search: 'Searching the web',
    read_file: 'Reading a file',
    write_file: 'Writing a file',
    read: 'Reading workspace files',
    ls: 'Listing workspace files',
    grep: 'Searching workspace files',
    knowledge_base_search: 'Searching the knowledge base',
    bash: 'Running a command',
    shell: 'Running a command',
  };

  function humanizeToolName(name) {
    const raw = String(name || 'tool');
    if (TOOL_LABELS[raw]) return TOOL_LABELS[raw];
    return raw.replace(/[_-]+/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
  }

  function toolSteps(tools) {
    if (!tools || !tools.length) return [];
    const seen = [];
    return tools.map((t) => {
      const name = typeof t === 'string' ? t : t.name || 'tool';
      if (seen[seen.length - 1] === name) return null;
      seen.push(name);
      return { kind: 'app', label: humanizeToolName(name) };
    }).filter(Boolean);
  }

  function assistantMessageHtml(m) {
    const steps = stepsHtml(toolSteps(m.toolCalls));
    let metaParts = [];
    // Show response time and the credits charged; never expose the provider,
    // model name, or raw USD cost in the Agents UI.
    if (m.analytics && m.analytics.duration_ms) metaParts.push(formatDuration(m.analytics.duration_ms));
    metaParts.push(`${creditsCost().agent_chat} credits`);
    if (m.tldr) metaParts.unshift(m.tldr);
    const meta = metaParts.length ? `<div class="msg-meta">${esc(metaParts.join(' · '))}</div>` : '';
    return `<div class="msg msg--assistant">
      ${steps}
      <div class="bubble bubble--assistant">${formatText(m.content)}</div>
      ${meta}
    </div>`;
  }

  function userMessageHtml(m) {
    return `<div class="msg msg--user"><div class="bubble bubble--user">${userBubble(m.content)}</div></div>`;
  }

  function pendingBubbleHtml(pending, label) {
    const steps = stepsHtml(toolSteps(pending.tools));
    const text = pending.content
      ? formatText(pending.content)
      : `<span class="typing" aria-hidden="true"><i></i><i></i><i></i></span><span>${esc(pending.status || label)}</span>`;
    return `<div class="msg msg--assistant msg--typing">
      ${steps}
      <div class="bubble bubble--assistant">${text}</div>
    </div>`;
  }

  function renderMessages(chat, pending, introHtml, label) {
    const messages = (chat && chat.messages) || [];
    const pendingHtml = pending
      ? `<div class="msg msg--user"><div class="bubble bubble--user">${userBubble(pending.userText)}</div></div>${pendingBubbleHtml(pending, label)}`
      : '';
    if (!messages.length && !pending) return introHtml || '';
    return messages.map((m) => (m.role === 'user' ? userMessageHtml(m) : assistantMessageHtml(m))).join('') + pendingHtml;
  }

  function renderChat() {
    if (!ws().agents.length) return renderMarketplace();
    let agentId = state.activeAgent;
    if (!agentId || !hiredById(agentId)) {
      agentId = ws().agents[0].id;
      state.activeAgent = agentId;
    }
    const a = hiredById(agentId);
    const role = rosterById(agentId) || a;
    const chat = state.chats[agentId];
    const assigned = a.allowedApps || [];
    const connectedLabels = assigned
      .filter((id) => appReadyForAgent(appById(id)))
      .map((id) => appById(id).name);
    const meta = connectedLabels.length
      ? `${role.category} · connected to ${connectedLabels.join(', ')}`
      : `${role.category} · Brain only — allow apps on the right`;
    const busyHere = state.busy.chat === agentId;
    const pending = busyHere && state.pendingChat && state.pendingChat.agentId === agentId ? state.pendingChat : null;
    const loadingChat = state.chatLoading[agentId] && !chat;
    const body = loadingChat
      ? `<div class="msg msg--assistant"><div class="bubble bubble--assistant"><span class="typing" aria-hidden="true"><i></i><i></i><i></i></span><span>Loading conversation…</span></div></div>`
      : renderMessages(chat, pending, chatIntroHtml(a), `${role.name} is thinking…`);
    const modelLabel = a.modelLabel || (role && role.provider ? `${role.provider}/${role.model}` : '');
    return `
    <div class="chat-wrap">
      <section class="chat-col" aria-label="Chat with ${esc(role.name)}">
        <header class="chat-head">
          <div class="chat-head-left">
            <span class="avatar avatar--md tone-${role.tone}">${role.initials}</span>
            <div>
              <h1 class="chat-name">${esc(role.name)}</h1>
              <p class="chat-meta">${esc(meta)}</p>
            </div>
          </div>
          <div class="chat-head-right">
            ${a.custom ? '<span class="pill pill--accent">Custom</span>' : ''}
            ${modelLabel ? `<span class="pill" title="Model used by this agent">${esc(modelLabel)}</span>` : ''}
            <button class="btn btn-ghost btn-sm" type="button" data-action="edit-agent" data-agent="${agentId}" ${busyHere ? 'disabled' : ''}>Edit agent</button>
            <button class="btn btn-ghost btn-sm" type="button" data-action="reset-chat" data-agent="${agentId}" ${busyHere ? 'disabled' : ''} title="Start a fresh conversation">New chat</button>
          </div>
        </header>
        <div class="messages" id="messages">
          ${body}
        </div>
        <div class="chat-foot">
          <form class="composer" data-form="chat">
            <textarea data-composer="chat" data-draft="chat:${agentId}" rows="1" placeholder="Message ${esc(role.name)}…" aria-label="Message ${esc(role.name)}" ${busyHere ? 'disabled' : ''}>${esc(state.drafts['chat:' + agentId] || '')}</textarea>
            <button class="send-btn" type="submit" aria-label="Send message" ${busyHere ? 'disabled' : ''}>${icon('send')}</button>
          </form>
          <p class="composer-hint">Enter to send · Shift+Enter for a new line · ${creditsCost().agent_chat} credits per reply</p>
        </div>
      </section>
      ${renderAgentContext(a, role)}
    </div>`;
  }

  function renderAgentContext(a, role) {
    const autCount = ws().automations.filter((x) => x.agent === a.id).length;
    // Custom agents can use any ready app; catalog agents stay scoped to their toolkit.
    const appIds = role.custom
      ? Array.from(new Set([...(a.allowedApps || []), ...appCatalog().filter((app) => appReadyForAgent(app)).map((app) => app.id)]))
      : Array.from(new Set([...(role.apps || []), ...(a.allowedApps || [])]));
    return `
    <aside class="context-panel" aria-label="Agent details">
      <div class="ctx-section">
        <div class="ctx-sec-head"><p class="eyebrow">Agent</p>${role.custom ? '<span class="pill pill--soft">Custom</span>' : ''}</div>
        <div class="ctx-agent"><span class="avatar avatar--lg tone-${role.tone}">${role.initials}</span><div><strong>${esc(role.name)}</strong><span>${esc(role.category)}</span></div></div>
        <span class="ctx-brief-label">Briefing</span>
        <p class="ctx-desc">${esc(role.instructions || role.desc)}</p>
        <button class="btn btn-ghost btn-sm ctx-edit" type="button" data-action="edit-agent" data-agent="${a.id}">${icon('settings')}Edit briefing</button>
      </div>
      <div class="ctx-section">
        <p class="eyebrow">Apps &amp; permissions</p>
        ${appIds.map((appId) => {
          const app = appById(appId);
          if (!app || appNeedsSetup(app)) return '';
          const connected = Boolean(app.connected);
          const on = connected && (a.allowedApps || []).includes(appId);
          return `<div class="ctx-app">
            <span class="app-mark tone-${app.tone}">${esc(app.mark)}</span>
            <div class="ctx-app-info"><strong>${esc(app.name)}</strong><span>${connected ? (on ? 'Allowed for this agent' : 'Connected · not allowed yet') : 'Not connected'}</span></div>
            <label class="switch switch--sm" title="${connected ? 'Allow or revoke this app' : 'Connect it in Apps first'}">
              <input type="checkbox" data-change="agent-app" data-agent="${a.id}" data-app="${appId}" ${on ? 'checked' : ''} ${connected ? '' : 'disabled'} aria-label="Allow ${esc(app.name)}" /><span></span>
            </label>
          </div>`;
        }).join('')}
        <button class="link-btn" type="button" data-action="nav" data-view="apps">Manage connected apps ${icon('arrow-right')}</button>
      </div>
      <div class="ctx-section">
        <p class="eyebrow">Skills</p>
        <div class="chips">${(role.skills || []).map((s) => `<span class="chip">${esc(s)}</span>`).join('') || '<span class="chip">General</span>'}</div>
      </div>
      <div class="ctx-section">
        <p class="eyebrow">Shared Brain</p>
        <ul class="ctx-brain">
          ${ws().brain.slice(0, 3).map((b) => `<li><span>${esc(b.title)}</span><span class="pill">${esc((b.tags && b.tags[0]) || (b.scope === 'team' ? 'Shared' : 'Agent'))}</span></li>`).join('') || '<li><span>No memories yet</span></li>'}
        </ul>
        <button class="link-btn" type="button" data-action="nav" data-view="brain">Open Brain ${icon('arrow-right')}</button>
      </div>
      <div class="ctx-section">
        <p class="eyebrow">Automations</p>
        <p class="ctx-desc">${autCount ? `${autCount} automation${autCount > 1 ? 's' : ''} assigned to ${esc(role.name)}.` : 'No automations for this agent yet.'}</p>
        <button class="link-btn" type="button" data-action="nav" data-view="automations">Open automations ${icon('arrow-right')}</button>
      </div>
      ${state.teamsUrl ? `
      <div class="ctx-section ctx-upgrade">
        <p class="eyebrow">Upgrade to Teams</p>
        <p class="ctx-desc">Want ${esc(role.name)} to hand work to other agents? In Workforce24 Teams, the Team Leader delegates one goal across your whole team.</p>
        ${teamsLinkHtml('See reasons to upgrade', 'btn btn-ghost btn-sm')}
      </div>` : ''}
    </aside>`;
  }

  /* ------------------------------------------------------------------ */
  /* Brain                                                               */
  /* ------------------------------------------------------------------ */
  function renderBrain() {
    const draft = state.drafts['brain-search'] || '';
    return `
    <div class="page page--narrow">
      <header class="page-head page-head--row">
        <div>
          <p class="eyebrow">Shared memory</p>
          <h1 class="page-title">Brain</h1>
          <p class="page-sub">One place for the facts your agents should always know — brand voice, customers, processes, and notes. Every agent you hire reads from it before it replies.</p>
        </div>
        <button class="btn btn-primary" type="button" data-action="brain-new">${icon('plus')}Add memory</button>
      </header>
      <div class="brain-layout">
        <section>
          <div class="search-box">
            ${icon('search')}
            <input type="search" data-filter="brain" data-draft="brain-search" placeholder="Search memory…" value="${esc(draft)}" aria-label="Search memory" />
          </div>
          <div class="brain-list" id="brain-list">
            ${ws().brain.map((item) => {
              const tag = (item.tags && item.tags[0]) || (item.scope === 'team' ? 'Shared' : 'Agent');
              const source = item.scope === 'member' ? (item.memberName || 'Agent memory') : 'Shared team memory';
              return `
            <article class="card brain-card" data-brain-card data-searchtext="${esc((item.title + ' ' + item.content + ' ' + tag).toLowerCase())}">
              <div class="brain-card-head">
                <span class="pill pill--soft">${esc(tag)}</span>
                <h3>${esc(item.title)}</h3>
                <button class="icon-btn icon-btn--sm" type="button" data-action="brain-delete" data-id="${esc(item.id)}" data-scope="${esc(item.scope)}" data-member="${esc(item.memberId || '')}" aria-label="Delete ${esc(item.title)}">${icon('x')}</button>
              </div>
              <div class="brain-card-body" style="font-size:12.5px;color:var(--ink-2);line-height:1.55">${formatText(item.content)}</div>
              <div class="brain-card-foot">
                <span>${esc(source)}</span>
                <span>Added ${esc(timeAgo(item.createdAt))}</span>
                <span class="pill pill--success">Shared with all agents</span>
              </div>
            </article>`;
            }).join('') || '<p class="empty-note">No memories yet — add the first fact your agents should know.</p>'}
          </div>
          <p class="empty-note" id="brain-empty" hidden>No memories match that search.</p>
        </section>
        <aside>
          <div class="card side-card">
            <p class="eyebrow">Why it matters</p>
            <h3>Every agent starts here</h3>
            <ul class="checklist">
              <li>${icon('check')}Shared across every agent you hire</li>
              <li>${icon('check')}Quoted in chat replies and automations</li>
              <li>${icon('check')}Lives in your workspace — encrypted at rest</li>
              <li>${icon('check')}Backed by the Teams knowledge base + memory store</li>
            </ul>
          </div>
          ${state.teamsUrl ? `
          <div class="card side-card promo-card">
            <p class="eyebrow">Upgrade to Teams</p>
            <h3>Share this Brain with your whole team</h3>
            <p>In Workforce24 Teams, teammates and multi-step workflows read the same knowledge base — with memory, approvals, and a full execution trail.</p>
            <button class="btn btn-primary btn-sm btn-block" type="button" data-action="upgrade-open">See reasons to upgrade ${icon('arrow-up-right')}</button>
          </div>` : ''}
          <form class="card side-card" data-form="brain-add">
            <p class="eyebrow">New memory</p>
            <label class="field"><span>Title</span><input name="title" data-brain-title type="text" placeholder="e.g. Refund policy" required /></label>
            <label class="field"><span>What should agents know?</span><textarea name="body" rows="4" placeholder="Write the fact in a sentence or two." required></textarea></label>
            <label class="field"><span>Tags (optional)</span><input name="tags" type="text" placeholder="e.g. Pricing, Policy" /></label>
            <button class="btn btn-primary btn-block" type="submit">Save to Brain</button>
          </form>
        </aside>
      </div>
    </div>`;
  }

  function applyBrainFilter() {
    const input = document.querySelector('[data-filter="brain"]');
    if (!input) return;
    const q = input.value.trim().toLowerCase();
    let visible = 0;
    document.querySelectorAll('[data-brain-card]').forEach((card) => {
      const show = !q || (card.dataset.searchtext || '').includes(q);
      card.hidden = !show;
      if (show) visible += 1;
    });
    const empty = document.getElementById('brain-empty');
    if (empty) empty.hidden = visible > 0;
  }

  /* ------------------------------------------------------------------ */
  /* Automations                                                         */
  /* ------------------------------------------------------------------ */
  function renderAutomations() {
    return `
    <div class="page">
      <header class="page-head page-head--row">
        <div>
          <p class="eyebrow">Automations</p>
          <h1 class="page-title">Work that runs <em>without you</em></h1>
          <p class="page-sub">Scheduled and event-driven tasks your agents run on a schedule. Every run adds to your activity and uses credits.</p>
        </div>
        <button class="btn btn-primary" type="button" data-action="new-automation">${icon('plus')}New automation</button>
      </header>
      <div class="aut-list">
        ${ws().automations.map((aut) => {
          const role = rosterById(aut.agent) || { name: aut.agentName, initials: initials(aut.agentName), tone: 'stone' };
          const running = state.busy.aut === aut.id;
          const lastRun = aut.lastRun ? `Last run: ${timeAgo(aut.lastRun)}` : 'Not run yet';
          const nextRun = aut.trigger === 'recurring' && aut.nextRunAt ? ` · Next run ${timeUntil(aut.nextRunAt)}` : '';
          return `
          <article class="card aut-card">
            <span class="aut-ic tone-${role.tone}">${icon('bolt')}</span>
            <div class="aut-body">
              <div class="aut-title-row">
                <h3>${esc(aut.name)}</h3>
                <span class="pill">${esc(aut.schedule)}</span>
                ${aut.enabled ? '' : '<span class="pill pill--soft">Paused</span>'}
              </div>
              <p class="aut-prompt">${esc(aut.prompt)}</p>
              <div class="aut-meta">
                <span class="mini-agent"><span class="avatar avatar--xs tone-${role.tone}">${role.initials}</span>${esc(role.name)}</span>
                <span class="aut-last">${running ? 'Running…' : esc(lastRun + nextRun)}</span>
              </div>
            </div>
            <div class="aut-actions">
              <button class="btn btn-ghost btn-sm" type="button" data-action="automation-run" data-id="${esc(aut.id)}" ${running ? 'disabled' : ''}>${running ? 'Running…' : 'Run now'}</button>
              <label class="switch" title="${aut.enabled ? 'Pause automation' : 'Enable automation'}">
                <input type="checkbox" data-change="automation-toggle" data-id="${esc(aut.id)}" ${aut.enabled ? 'checked' : ''} aria-label="Enable ${esc(aut.name)}" /><span></span>
              </label>
              <button class="icon-btn icon-btn--sm" type="button" data-action="automation-delete" data-id="${esc(aut.id)}" aria-label="Delete ${esc(aut.name)}">${icon('x')}</button>
            </div>
          </article>`;
        }).join('') || '<p class="empty-note">No automations yet — create one to put an agent on a schedule.</p>'}
      </div>
      <div class="card info-row">
        ${icon('bolt')}
        <p><strong>How runs work here:</strong> automations fire on a schedule or app event, run one agent at a time, and post results to your activity feed. For multi-step workflows, webhooks, and a step-level execution trail, upgrade to <strong>Workforce24 Teams</strong>. ${teamsLinkHtml('Upgrade to Teams')}</p>
      </div>
    </div>`;
  }

  function newAutomationModalHtml() {
    const opts = (ws() && ws().scheduleOptions) || [
      { label: 'Every weekday at 9:00' },
      { label: 'Every Monday at 8:00' },
    ];
    return `
    <div class="modal-backdrop" data-action="modal-backdrop">
      <div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="aut-modal-title">
        <div class="modal-head">
          <div><p class="eyebrow">New automation</p><h2 id="aut-modal-title">Put an agent on a schedule</h2></div>
          <button class="icon-btn" type="button" data-action="modal-close" aria-label="Close">${icon('x')}</button>
        </div>
        <p class="modal-sub">Pick an agent, choose when it runs, and tell it what to do. Runs use ${creditsCost().automation_run} credits each.</p>
        <form data-form="automation-create">
          <label class="field"><span>Name</span><input name="name" type="text" placeholder="e.g. Friday pipeline digest" required /></label>
          <div class="field-row">
            <label class="field"><span>Agent</span>
              <select name="agent">${ws().agents.map((a) => `<option value="${esc(a.id)}">${esc(a.name)}</option>`).join('')}</select>
            </label>
            <label class="field"><span>When it runs</span>
              <select name="schedule">
                ${opts.map((o) => `<option>${esc(o.label)}</option>`).join('')}
              </select>
            </label>
          </div>
          <label class="field"><span>Instruction</span><textarea name="prompt" rows="3" placeholder="Tell the agent what to do and what to include." required></textarea></label>
          <div class="modal-actions">
            <button class="btn btn-ghost" type="button" data-action="modal-close">Cancel</button>
            <button class="btn btn-primary" type="submit">Create automation</button>
          </div>
        </form>
      </div>
    </div>`;
  }

  /* ------------------------------------------------------------------ */
  /* Apps                                                                */
  /* ------------------------------------------------------------------ */
  function renderApps() {
    const apps = appCatalog();
    const connectedCount = apps.filter((a) => a.connected).length;
    const needsSetupCount = apps.filter((a) => appNeedsSetup(a)).length;
    return `
    <div class="page">
      <header class="page-head">
        <p class="eyebrow">Connected apps</p>
        <h1 class="page-title">Give your agents <em>real tools</em></h1>
        <p class="page-sub">Connect an app, configure its credentials, then choose which agents can use it. Credentials live as AES-256-GCM envelopes in your workspace's encrypted secrets store.</p>
      </header>
      <div class="apps-summary">
        <span class="pill pill--success">${connectedCount} of ${apps.length} connected</span>
        ${needsSetupCount ? `<span class="pill pill--warn">${needsSetupCount} need${needsSetupCount === 1 ? 's' : ''} setup</span>` : ''}
        <span class="apps-summary-note">Configure apps with the same forms as Workforce24 Teams — credentials are saved once for your workspace.</span>
      </div>
      <div class="apps-grid">
        ${apps.map((app) => {
          const connected = Boolean(app.connected);
          const needsSetup = appNeedsSetup(app);
          const usedBy = ws().agents.filter((a) => (a.allowedApps || []).includes(app.id)).length;
          return `
          <article class="card app-card ${connected ? 'is-connected' : ''}">
            <div class="app-head">
              <span class="app-mark tone-${app.tone}">${esc(app.mark)}</span>
              <div><h3>${esc(app.name)}</h3><span class="app-cat">${esc(app.category)}</span></div>
              ${connected ? `<span class="pill ${needsSetup ? 'pill--warn' : 'pill--success'}">${needsSetup ? 'Needs setup' : 'Connected'}</span>` : ''}
            </div>
            <p>${esc(app.desc)}</p>
            <div class="app-foot">
              <span class="app-used">${usedBy ? `Used by ${usedBy} agent${usedBy > 1 ? 's' : ''}` : 'Not assigned to an agent yet'}</span>
              <div class="app-actions">
                <button class="btn ${needsSetup ? 'btn-soft' : 'btn-ghost'} btn-sm" type="button" data-action="configure-app" data-app="${esc(app.id)}">Configure</button>
                <button class="btn ${connected ? 'btn-ghost' : 'btn-primary'} btn-sm" type="button" data-action="toggle-app" data-app="${esc(app.id)}">${connected ? 'Disconnect' : 'Connect'}</button>
              </div>
            </div>
          </article>`;
        }).join('')}
      </div>
      <div class="card info-row">
        ${icon('shield')}
        <p><strong>Least privilege by default:</strong> connecting an app doesn't give every agent access. Open an agent's chat to allow or revoke specific apps. Need shared app governance, SSO, and per-member RBAC? That's in <strong>Workforce24 Teams</strong>. ${teamsLinkHtml('Upgrade to Teams')}</p>
      </div>
    </div>`;
  }

  /* ------------------------------------------------------------------ */
  /* Marketplace                                                         */
  /* ------------------------------------------------------------------ */
  function renderMarketplace() {
    const allRoles = rosterList();
    const roster = allRoles.filter((a) => !a.custom);
    const customHired = ws().agents.filter((a) => a.custom);
    const maxAgents = ws().maxAgents || 3;
    const atLimit = ws().agents.length >= maxAgents;
    const cats = ['All', ...Array.from(new Set(roster.map((a) => a.category)))];
    const draft = state.drafts['market-search'] || '';
    return `
    <div class="page">
      <header class="page-head page-head--row">
        <div>
          <p class="eyebrow">Marketplace</p>
          <h1 class="page-title">Hire or create an <em>agent</em></h1>
          <p class="page-sub">Hire a ready-made role from the catalog, or build your own separate agent with its own instructions, tone, and app access. Every agent shares your Brain and only gets the apps you allow.</p>
        </div>
        <button class="btn btn-primary" type="button" data-action="custom-agent-new">${icon('plus')}Create custom agent</button>
      </header>
      ${atLimit && state.teamsUrl ? `
      <div class="card info-row teams-nudge">
        ${icon('users')}
        <p><strong>You're using ${ws().agents.length} of ${maxAgents} agents on the Agents plan.</strong> Need more? Workforce24 Teams — cloud-hosted or run locally — adds unlimited agents, Team Leader delegation, multi-step workflows, and SSO. ${teamsLinkHtml('Upgrade to Teams', 'link-btn', 'agents-limit')}</p>
      </div>` : ''}
      ${customHired.length ? `
      <section class="custom-agents">
        <div class="sec-head"><h2>Your custom agents</h2><span class="agent-meta">Built by you · separate chats and permissions</span></div>
        <div class="market-grid">
          ${customHired.map((a) => {
            const role = rosterById(a.id) || a;
            const assigned = (a.apps || []).filter((id) => appReadyForAgent(appById(id))).length;
            return `
            <article class="card market-card market-card--custom">
              <div class="market-head">
                <span class="avatar avatar--md tone-${role.tone}">${role.initials}</span>
                <div><span class="eyebrow">Custom · ${esc(role.category)}</span><h3>${esc(role.name)}</h3></div>
              </div>
              <p class="market-desc">${esc(role.desc)}</p>
              <div class="chips">${(role.skills || []).map((s) => `<span class="chip">${esc(s)}</span>`).join('') || '<span class="chip">General</span>'}</div>
              <div class="market-foot">
                <span class="agent-meta">${assigned ? `${assigned} app${assigned > 1 ? 's' : ''} allowed` : 'Brain only'}</span>
                <span class="market-foot-actions">
                  <button class="btn btn-ghost btn-sm" type="button" data-action="edit-agent" data-agent="${esc(a.id)}">Edit agent</button>
                  <button class="btn btn-soft btn-sm" type="button" data-action="open-agent" data-agent="${esc(a.id)}">Open chat</button>
                </span>
              </div>
            </article>`;
          }).join('')}
        </div>
      </section>` : ''}
      <div class="sec-head market-sec-head"><h2>${customHired.length ? 'Catalog roles' : 'Ready-made agents'}</h2><span class="agent-meta">${roster.length} templates</span></div>
      <div class="market-tools">
        <div class="search-box">
          ${icon('search')}
          <input type="search" data-filter="market" data-draft="market-search" placeholder="Search agents and skills…" value="${esc(draft)}" aria-label="Search agents" />
        </div>
        <div class="cat-row">
          ${cats.map((c) => `<button type="button" class="chip chip--btn ${state.marketCat === c ? 'is-active' : ''}" data-action="market-cat" data-cat="${esc(c)}">${esc(c)}</button>`).join('')}
        </div>
      </div>
      <div class="market-grid" id="market-grid">
        ${roster.map((a) => {
          const hired = Boolean(hiredById(a.id));
          const hiring = state.busy.hire === a.id;
          return `
          <article class="card market-card" data-market-card data-cat="${esc(a.category)}" data-searchtext="${esc((a.name + ' ' + a.category + ' ' + a.desc + ' ' + a.skills.join(' ')).toLowerCase())}">
            <div class="market-head">
              <span class="avatar avatar--md tone-${a.tone}">${a.initials}</span>
              <div><span class="eyebrow">${esc(a.category)}</span><h3>${esc(a.name)}</h3></div>
            </div>
            <p class="market-desc">${esc(a.desc)}</p>
            <div class="chips">${a.skills.map((s) => `<span class="chip">${esc(s)}</span>`).join('')}</div>
            <div class="market-foot">
              ${hired
                ? `<span class="hired-note">${icon('check')}Hired</span><button class="btn btn-soft btn-sm" type="button" data-action="open-agent" data-agent="${esc(a.id)}">Open chat</button>`
                : `<span class="agent-meta">${esc(a.category)}</span><button class="btn btn-primary btn-sm" type="button" data-action="hire-agent" data-agent="${esc(a.id)}" ${hiring ? 'disabled' : ''}>${hiring ? 'Hiring…' : 'Hire agent'}</button>`}
            </div>
          </article>`;
        }).join('')}
      </div>
      <p class="empty-note" id="market-empty" hidden>No agents match that search. Try a different word or category.</p>
      ${state.teamsUrl ? `
      <div class="card promo-card market-teams">
        <div class="market-teams-copy">
          <p class="eyebrow">Upgrade to the Teams plan</p>
          <h3>Need a team, not just separate agents?</h3>
          <p>Workforce24 Teams is cloud-hosted or can run locally on the same account — unlimited agents and teammates, Team Chat delegation through the Team Leader, multi-step workflows, execution trails, and SSO.</p>
        </div>
        <button class="btn btn-primary" type="button" data-action="upgrade-open">See reasons to upgrade ${icon('arrow-up-right')}</button>
      </div>` : ''}
    </div>`;
  }

  function applyMarketFilter() {
    const search = (state.drafts['market-search'] || '').trim().toLowerCase();
    let visible = 0;
    document.querySelectorAll('[data-market-card]').forEach((card) => {
      const show = (state.marketCat === 'All' || card.dataset.cat === state.marketCat) && (!search || (card.dataset.searchtext || '').includes(search));
      card.hidden = !show;
      if (show) visible += 1;
    });
    const empty = document.getElementById('market-empty');
    if (empty) empty.hidden = visible > 0;
  }

  /* ------------------------------------------------------------------ */
  /* Templates (pre-built playbooks)                                     */
  /* ------------------------------------------------------------------ */
  function renderTemplates() {
    const hired = ws().agents || [];
    const cats = ['All', ...Array.from(new Set(TEMPLATES.map((t) => t.cat)))];
    const draft = state.drafts['template-search'] || '';
    return `
    <div class="page">
      <header class="page-head page-head--row">
        <div>
          <p class="eyebrow">Templates</p>
          <h1 class="page-title">Start from a proven <em>playbook</em></h1>
          <p class="page-sub">Ready-made asks from our agency playbook — each one maps to an agent you can hire or already have. Pick a template, load the prompt into an agent, and tweak it to fit your client.</p>
        </div>
        <button class="btn btn-ghost" type="button" data-action="tour-open">${icon('help')}Show me how to use it</button>
      </header>
      <div class="market-tools">
        <div class="search-box">
          ${icon('search')}
          <input type="search" data-filter="template" data-draft="template-search" placeholder="Search templates, outcomes, agents…" value="${esc(draft)}" aria-label="Search templates" />
        </div>
        <div class="cat-row">
          ${cats.map((c) => `<button type="button" class="chip chip--btn ${state.templateCat === c ? 'is-active' : ''}" data-action="template-cat" data-cat="${esc(c)}">${esc(c)}</button>`).join('')}
        </div>
      </div>
      <div class="template-grid" id="template-grid">
        ${TEMPLATES.map((t) => {
          const role = rosterById(t.roleId);
          const hiredHere = Boolean(hiredById(t.roleId));
          return `
          <article class="card template-card" data-template-card data-cat="${esc(t.cat)}" data-searchtext="${esc((t.title + ' ' + t.desc + ' ' + t.cat + ' ' + (role ? role.name : '') + ' ' + t.outcome).toLowerCase())}">
            <div class="template-head">
              <span class="avatar avatar--sm tone-${role ? role.tone : 'stone'}">${role ? role.initials : 'AI'}</span>
              <div><span class="eyebrow">${esc(t.cat)}</span><h3>${esc(t.title)}</h3></div>
              ${hiredHere ? `<span class="pill pill--success template-hired">${icon('check')}Hired</span>` : ''}
            </div>
            <p class="template-desc">${esc(t.desc)}</p>
            <p class="template-prompt">${esc(t.prompt)}</p>
            <div class="template-foot">
              <span class="template-outcome">${icon('list')}${esc(t.outcome)}</span>
              <button class="btn btn-primary btn-sm" type="button" data-action="template-use" data-template="${esc(t.id)}">Use template</button>
            </div>
            <p class="template-role">Built for ${role ? esc(role.name) : 'any agent'}${hiredHere ? ' · already hired' : (role ? ' · not hired yet' : '')}</p>
          </article>`;
        }).join('')}
      </div>
      <p class="empty-note" id="template-empty" hidden>No templates match that search. Try a different word or category.</p>
    </div>`;
  }

  function applyTemplateFilter() {
    const search = (state.drafts['template-search'] || '').trim().toLowerCase();
    let visible = 0;
    document.querySelectorAll('[data-template-card]').forEach((card) => {
      const show = (state.templateCat === 'All' || card.dataset.cat === state.templateCat) && (!search || (card.dataset.searchtext || '').includes(search));
      card.hidden = !show;
      if (show) visible += 1;
    });
    const empty = document.getElementById('template-empty');
    if (empty) empty.hidden = visible > 0;
  }

  /* ------------------------------------------------------------------ */
  /* Billing                                                             */
  /* ------------------------------------------------------------------ */
  function billingPlanCardHtml(tier, interval, b) {
    const subscribed = Boolean(b && b.subscribed);
    const isCurrent = subscribed && b.tier === tier.id && b.interval === interval;
    const busy = state.billingBusy;
    const intervalMonths = { monthly: 1, quarterly: 3, annual: 12 };
    const months = intervalMonths[interval] || 1;
    const termCents = interval === 'annual'
      ? tier.annual_cents
      : interval === 'quarterly' ? tier.quarterly_cents : tier.monthly_cents;
    const price = Math.round(termCents / months);
    const savings = interval === 'monthly' || !tier.monthly_cents
      ? 0
      : Math.round((1 - termCents / (tier.monthly_cents * months)) * 100);
    const busyKey = `plan:${tier.id}:${interval}`;
    let cta = '';
    if (isCurrent) {
      cta = `<button class="btn btn-ghost btn-block" type="button" disabled>${icon('check')}Current plan</button>`;
    } else {
      const label = subscribed
        ? `Switch to ${intervalLabel(interval).toLowerCase()} billing`
        : 'Start your plan';
      cta = `<button class="btn btn-primary btn-block" type="button" data-action="billing-checkout" data-tier="${esc(tier.id)}" data-interval="${esc(interval)}" ${busy ? 'disabled' : ''}>${busy === busyKey ? 'Opening checkout…' : esc(label)}</button>`;
    }
    const note = interval === 'annual'
      ? `Billed annually · save ${savings}%`
      : interval === 'quarterly'
        ? `Billed quarterly · save ${savings}%`
        : 'Billed monthly';
    return `
      <article class="card plan-card plan-card--popular${isCurrent ? ' plan-card--current' : ''}">
        <div class="plan-head">
          <h3>${esc(tier.name)}</h3>
          <p>${esc(tier.tagline)}</p>
        </div>
        <div class="plan-price-row">
          <span class="plan-price">${formatPrice(price)}</span>
          <span class="plan-period">/month</span>
        </div>
        <p class="plan-annual-note">${note}</p>
        <p class="plan-credit"><strong>${formatNumber(tier.credits_per_month)} credits / month</strong> · up to ${tier.max_agents} agents</p>
        <ul class="plan-features">
          ${(tier.features || []).map((f) => `<li>${icon('check')}<span>${esc(f)}</span></li>`).join('')}
        </ul>
        <div class="plan-cta">${cta}</div>
      </article>`;
  }

  function renderBilling() {
    const b = billingInfo() || {
      subscribed: false,
      tier: 'trial',
      tier_name: 'Free trial',
      status: 'none',
      max_agents: 3,
      credits_per_month: 250,
      pricing: [],
      topups: [],
      payments: [],
      provider: 'demo',
    };
    const pricing = b.pricing || [];
    const topups = b.topups || [];
    const interval = currentBillingInterval();
    const statusLabel = b.subscribed
      ? (b.status === 'past_due' ? 'Payment past due' : 'Active')
      : (b.status === 'canceled' ? 'Canceled' : 'Free trial');
    const statusClass = b.subscribed ? 'pill--success' : (b.status === 'canceled' ? 'pill--danger' : 'pill--soft');
    const notice = b.provider === 'demo'
      ? 'Demo billing is active in this environment — checkout is simulated and the plan activates instantly. Connect Stripe keys to collect real payments.'
      : b.provider === 'unconfigured'
        ? 'Payments are not configured on this server yet. Add Stripe keys to enable checkout.'
        : 'Checkout and the billing portal are secured by Stripe. Card details never touch our servers.';
    const periodEndLabel = b.subscribed && b.current_period_end
      ? `${b.cancel_at_period_end ? 'Ends' : 'Renews'} ${formatDate(b.current_period_end)}`
      : '';
    return `
    <div class="page billing-page">
      <header class="page-head">
        <p class="eyebrow">Billing</p>
        <h1 class="page-title">Plan &amp; <em>billing</em></h1>
        <p class="page-sub">One simple plan for a monthly credit allowance — top up credits anytime. Monthly, quarterly, and annual billing are all supported — annual saves 68%.</p>
      </header>
      <div class="card billing-current">
        <div class="billing-current-main">
          <div class="billing-current-top">
            <span class="billing-plan-name">${esc(b.tier_name || 'Free trial')}${b.subscribed && b.interval ? ` · ${intervalLabel(b.interval)}` : ''}</span>
            <span class="pill ${statusClass}">${esc(statusLabel)}</span>
          </div>
          <div class="billing-current-facts">
            <span><strong>${formatNumber(creditsLeft())}</strong> credits left</span>
            <span><strong>${formatNumber(b.credits_per_month || creditsAllowance())}</strong> credits / month</span>
            <span><strong>${formatNumber(ws().maxAgents || b.max_agents || 3)}</strong> agents allowed</span>
            ${b.subscribed && b.credits_reset_at ? `<span>Credits renew ${esc(formatDate(b.credits_reset_at))}</span>` : ''}
            ${periodEndLabel ? `<span>${esc(periodEndLabel)}</span>` : ''}
          </div>
        </div>
        <div class="billing-current-actions">
          ${b.subscribed && b.can_manage ? `<button class="btn btn-ghost btn-sm" type="button" data-action="billing-portal">Manage billing ${icon('arrow-up-right')}</button>` : ''}
          ${!b.subscribed ? `<span class="billing-hint">Your workspace started with ${formatNumber((b.trial && b.trial.credits_per_month) || 250)} free credits.</span>` : ''}
        </div>
      </div>
      <p class="billing-provider-note ${b.provider === 'demo' ? 'billing-provider-note--demo' : ''}">${icon('shield')}<span>${esc(notice)}</span></p>

      <div class="billing-section-head">
        <div>
          <h2 class="sec-title">Plan</h2>
          <p class="sec-sub">The plan includes all 32 AI employees, all app integrations, the shared Brain, and automations. Credits reset monthly.</p>
        </div>
        <div class="billing-toggle" role="group" aria-label="Billing interval">
          <button type="button" class="${interval === 'monthly' ? 'is-active' : ''}" data-action="billing-interval" data-interval="monthly" aria-pressed="${interval === 'monthly'}">Monthly</button>
          <button type="button" class="${interval === 'quarterly' ? 'is-active' : ''}" data-action="billing-interval" data-interval="quarterly" aria-pressed="${interval === 'quarterly'}">Quarterly <span>Save 51%</span></button>
          <button type="button" class="${interval === 'annual' ? 'is-active' : ''}" data-action="billing-interval" data-interval="annual" aria-pressed="${interval === 'annual'}">Annual <span>Save 68%</span></button>
        </div>
      </div>
      <div class="plan-grid">
        ${pricing.map((tier) => billingPlanCardHtml(tier, interval, b)).join('')}
      </div>

      <div class="billing-section-head">
        <div>
          <h2 class="sec-title">Top up credits</h2>
          <p class="sec-sub">Need a little more this month? Top-up credits are added instantly and never expire.</p>
        </div>
      </div>
      <div class="pack-grid">
        ${topups.map((pack) => `
          <div class="card pack-card">
            <div>
              <strong class="pack-credits">${formatNumber(pack.credits)} credits</strong>
              <span class="pack-blurb">${esc(pack.blurb || '')}</span>
            </div>
            <button class="btn btn-ghost btn-sm" type="button" data-action="buy-topup" data-pack="${esc(pack.id)}" ${state.billingBusy ? 'disabled' : ''}>Buy for ${formatPrice(pack.price_cents)}</button>
          </div>`).join('')}
      </div>

      <div class="billing-section-head">
        <div>
          <h2 class="sec-title">Payment history</h2>
          <p class="sec-sub">Receipts for plan payments and credit top-ups.</p>
        </div>
      </div>
      <div class="card payments-card">
        ${(b.payments || []).length ? `
          <div class="payments-list">
            ${b.payments.map((p) => `
              <div class="payment-row">
                <div class="payment-main">
                  <strong>${esc(p.description)}</strong>
                  <span>${esc(formatDate(p.created_at))}${p.type === 'topup' ? ' · Credit top-up' : ' · Plan payment'}</span>
                </div>
                ${p.invoice_url ? `<a class="link-btn payment-receipt" href="${esc(p.invoice_url)}" target="_blank" rel="noopener">Receipt ${icon('arrow-up-right')}</a>` : ''}
                <span class="payment-amount">${formatPrice(p.amount_cents)}</span>
                <span class="pill ${p.status === 'paid' ? 'pill--success' : 'pill--soft'}">${esc(p.status)}</span>
              </div>`).join('')}
          </div>` : '<p class="empty-note">No payments yet. Choose a plan or top up credits to get started.</p>'}
      </div>
    </div>`;
  }

  /* ------------------------------------------------------------------ */
  /* Settings                                                            */
  /* ------------------------------------------------------------------ */
  function renderSettings() {
    const apps = appCatalog();
    const connected = apps.filter((a) => a.connected);
    const role = state.user && state.user.role ? state.user.role : 'member';
    return `
    <div class="page page--narrow">
      <header class="page-head">
        <p class="eyebrow">Settings</p>
        <h1 class="page-title">Workspace <em>settings</em></h1>
      </header>
      <div class="settings-grid">
        <div class="card setting-card">
          <div class="sec-head" style="margin-bottom:0"><h2>Plan</h2><span class="pill pill--accent">${esc(billingPlanLabel())}</span></div>
          <p>You're on ${esc(billingPlanLabel())}: up to ${ws().maxAgents || 3} separate agents — catalog roles or custom-built — each with its own chat and app access, a shared Brain, ${apps.length} app integrations, and scheduled automations.${billingInfo() && billingInfo().subscribed ? ` Includes ${formatNumber(creditsAllowance())} credits every month.` : ` Your workspace has ${formatNumber(creditsLeft())} free trial credits — start the plan for monthly credits and all 32 AI employees.`}</p>
          <p class="small">Workforce24 Teams is a separate product on the same account — use it cloud-hosted or run it locally. The Teams plan covers Team Chat, workflows, execution trails, RBAC, and SSO.</p>
          <div class="demo-btns">
            <button class="btn btn-primary btn-sm" type="button" data-action="nav" data-view="billing">Plan &amp; billing ${icon('arrow-right')}</button>
            ${state.teamsUrl ? `<button class="btn btn-ghost btn-sm" type="button" data-action="upgrade-open">Upgrade to Teams ${icon('arrow-up-right')}</button>` : ''}
          </div>
        </div>
        <div class="card setting-card">
          <div class="sec-head" style="margin-bottom:0"><h2>Usage &amp; credits</h2><span class="pill">${creditsLeft()} left</span></div>
          <div class="meter meter--lg" aria-hidden="true"><span style="width:${creditsPct()}%"></span></div>
          <p>${creditsLeft()} of ${creditsTotal()} credits left${billingInfo() && billingInfo().subscribed ? ' this cycle' : ''}. Agent replies use ${creditsCost().agent_chat} credits, and automation runs ${creditsCost().automation_run}.${(billingInfo() && billingInfo().topup_credits) ? ` Includes ${formatNumber(billingInfo().topup_credits)} top-up credits.` : ''}</p>
          <div class="demo-btns">
            <button class="btn btn-ghost btn-sm" type="button" data-action="nav" data-view="billing">View billing</button>
            <button class="btn btn-primary btn-sm" type="button" data-action="buy-topup" data-pack="credits-250">Top up 250 credits</button>
          </div>
        </div>
        <div class="card setting-card">
          <div class="sec-head" style="margin-bottom:0"><h2>Profile</h2></div>
          <dl class="kv">
            <dt>Name</dt><dd>${esc((state.user && (state.user.name || state.user.username)) || '')}</dd>
            <dt>Username</dt><dd>${esc((state.user && state.user.username) || '')}</dd>
            <dt>Email</dt><dd>${esc((state.user && state.user.email) || '')}</dd>
            <dt>Role</dt><dd>${esc(role)}</dd>
          </dl>
          <form data-form="workspace-rename" class="field-row" style="align-items:flex-end;gap:8px;margin-top:4px">
            <label class="field" style="margin:0;flex:1"><span>Workspace name</span><input name="name" type="text" value="${esc(ws().name)}" required /></label>
            <button class="btn btn-ghost btn-sm" type="submit">Save</button>
          </form>
        </div>
        <div class="card setting-card">
          <div class="sec-head" style="margin-bottom:0"><h2>Connected apps</h2><span class="pill">${connected.length} of ${apps.length}</span></div>
          <p>${connected.map((a) => esc(a.name)).join(', ') || 'No apps connected yet.'}</p>
          <div><button class="link-btn" type="button" data-action="nav" data-view="apps">Manage apps ${icon('arrow-right')}</button></div>
        </div>
        <div class="card setting-card">
          <div class="sec-head" style="margin-bottom:0"><h2>Workforce24 Teams</h2><span class="pill pill--soft">Cloud-hosted or local</span></div>
          <p>Teams is its own product with its own plan on the same account — cloud-hosted or run locally. Upgrade for Team Chat, workflows, execution trails, RBAC, SSO, providers, and compliance controls.</p>
          <div class="demo-btns">
            ${state.teamsUrl ? `<button class="btn btn-primary btn-sm" type="button" data-action="upgrade-open">Upgrade to Teams ${icon('arrow-up-right')}</button>` : ''}
            <button class="btn btn-ghost btn-sm" type="button" data-action="sign-out">Sign out</button>
          </div>
        </div>
        <div class="card setting-card setting-card--wide">
          <div class="sec-head" style="margin-bottom:0"><h2>How Agents maps to the platform</h2><span class="pill pill--soft">Live wiring</span></div>
          <p>Everything in this app is live on the shared Workforce24 backend:</p>
          <div class="map-grid">
            <div><strong>Agent</strong><span>Member record with role, instructions, apps, and skills</span></div>
            <div><strong>Brain</strong><span>Knowledge base + memory store shared by members</span></div>
            <div><strong>Automations</strong><span>Schedules executed by the Agents scheduler via member chat</span></div>
            <div><strong>Apps</strong><span>Catalog app packages with per-member tool permissions</span></div>
            <div><strong>Teams app</strong><span>Team Chat, workflows, executions, webhooks, RBAC, and SSO on the same account — cloud-hosted or run locally</span></div>
          </div>
        </div>
        <div class="card setting-card setting-card--wide">
          <div class="sec-head" style="margin-bottom:0"><h2>Workspace controls</h2></div>
          <div class="demo-btns">
            <button class="btn btn-ghost btn-sm" type="button" data-action="onboard-restart">Re-run setup</button>
            <button class="btn btn-ghost btn-sm" type="button" data-action="refresh-workspace">Refresh workspace</button>
            <button class="btn btn-ghost btn-sm" type="button" data-action="sign-out">Sign out</button>
          </div>
        </div>
      </div>
    </div>`;
  }

  /* ------------------------------------------------------------------ */
  /* Modals                                                              */
  /* ------------------------------------------------------------------ */
  function renderModal() {
    const root = document.getElementById('modal-root');
    if (!root) return;
    if (!state.modal) {
      root.innerHTML = '';
      return;
    }
    if (state.modal.type === 'teams') root.innerHTML = teamsModalHtml(state.modal.reason);
    else if (state.modal.type === 'newAutomation') root.innerHTML = newAutomationModalHtml();
    else if (state.modal.type === 'customAgent') root.innerHTML = customAgentModalHtml(state.modal);
    else if (state.modal.type === 'credits') root.innerHTML = creditsModalHtml();
    else if (state.modal.type === 'runResult') root.innerHTML = runResultModalHtml(state.modal);
    else if (state.modal.type === 'template') root.innerHTML = templateModalHtml(state.modal);
    else if (state.modal.type === 'tour') root.innerHTML = tourModalHtml(state.modal);
    else if (state.modal.type === 'appConfig') root.innerHTML = appConfigModalHtml(state.modal);
    else root.innerHTML = '';
    if (state.modal && state.modal.type === 'appConfig' && integrationRegistry) {
      try {
        integrationRegistry.afterRenderTeamApps(root);
      } catch (err) {
        console.warn('[agents] app config render failed:', err);
      }
    }
  }

  function templateModalHtml(m) {
    const tpl = templateById(m.templateId);
    if (!tpl) return '';
    const hired = ws().agents || [];
    const max = ws().maxAgents || 3;
    const atLimit = hired.length >= max;
    const role = rosterById(tpl.roleId);
    const roleHired = hired.some((a) => a.id === tpl.roleId);
    const selected = templateDefaultAgentValue(tpl);
    const hireValue = `__hire:${tpl.roleId}`;
    return `
    <div class="modal-backdrop" data-action="modal-backdrop">
      <div class="modal-card modal-card--template" role="dialog" aria-modal="true" aria-labelledby="template-modal-title">
        <div class="modal-head">
          <div>
            <p class="eyebrow">Template · ${esc(tpl.cat)}</p>
            <h2 id="template-modal-title">${esc(tpl.title)}</h2>
          </div>
          <button class="icon-btn" type="button" data-action="modal-close" aria-label="Close">${icon('x')}</button>
        </div>
        <p class="modal-sub">${esc(tpl.desc)}</p>
        <div class="template-prompt template-prompt--full">${esc(tpl.prompt)}</div>
        <form data-form="template-use">
          <input type="hidden" name="template" value="${esc(tpl.id)}" />
          <label class="field">
            <span>Run this prompt with</span>
            <select name="agentId" data-change="template-agent">
              ${!roleHired && role && !atLimit ? `<option value="${esc(hireValue)}" ${selected === hireValue ? 'selected' : ''}>Hire ${esc(role.name)} (recommended)</option>` : ''}
              ${hired.map((a) => `<option value="${esc(a.id)}" ${selected === a.id ? 'selected' : ''}>${esc(a.name)}${a.id === tpl.roleId ? ' · recommended' : ''}</option>`).join('')}
            </select>
          </label>
          ${!roleHired && role && atLimit ? `<p class="field-hint">This template was built for ${esc(role.name)}. You're at the ${max}-agent limit on the Agents plan, so pick one of your hired agents — or upgrade to Teams for unlimited agents.</p>` : ''}
          ${roleHired ? `<p class="field-hint">${esc(role.name)} is already hired. The prompt opens pre-filled in chat so you can adjust it before sending.</p>` : (!atLimit ? `<p class="field-hint">Hiring ${esc(role.name)} adds one of your ${max} agent slots. The prompt opens pre-filled — edit it and hit send when ready.</p>` : '')}
          <div class="modal-actions">
            <button class="btn btn-ghost" type="button" data-action="modal-close">Cancel</button>
            <button class="btn btn-primary" type="submit" id="template-submit">${esc(templateSubmitLabel(selected))}</button>
          </div>
        </form>
      </div>
    </div>`;
  }

  function tourModalHtml(m) {
    const step = Math.max(0, Math.min(TOUR_STEPS.length - 1, Number(m.step) || 0));
    const s = TOUR_STEPS[step];
    const last = step === TOUR_STEPS.length - 1;
    return `
    <div class="modal-backdrop" data-action="modal-backdrop">
      <div class="modal-card modal-card--tour" role="dialog" aria-modal="true" aria-labelledby="tour-title">
        <div class="modal-head">
          <div>
            <p class="eyebrow">${esc(s.eyebrow)}</p>
            <h2 id="tour-title">${esc(s.title)}</h2>
          </div>
          <button class="icon-btn" type="button" data-action="tour-finish" aria-label="Close tour">${icon('x')}</button>
        </div>
        <div class="tour-body">
          <span class="tour-ic">${icon(s.icon)}</span>
          <p class="modal-sub">${esc(s.body)}</p>
          <p class="tour-tip">${icon('spark')}<span>${esc(s.tip)}</span></p>
        </div>
        <div class="tour-foot">
          <div class="tour-dots" aria-hidden="true">${TOUR_STEPS.map((_, i) => `<i class="${i === step ? 'is-on' : ''}"></i>`).join('')}</div>
          <span class="tour-count">${step + 1} of ${TOUR_STEPS.length}</span>
        </div>
        <div class="modal-actions">
          <button class="btn btn-ghost btn-sm" type="button" data-action="tour-finish">${last ? 'Done' : 'Skip tour'}</button>
          ${step > 0 ? `<button class="btn btn-ghost" type="button" data-action="tour-back">Back</button>` : ''}
          ${last
            ? `<button class="btn btn-primary" type="button" data-action="tour-finish">${icon('check')}Got it</button>`
            : `<button class="btn btn-primary" type="button" data-action="tour-next">Next ${icon('arrow-right')}</button>`}
        </div>
      </div>
    </div>`;
  }

  function teamsModalHtml(reason) {
    const appCount = appCatalog().length || 9;
    const maxAgents = (ws() && ws().maxAgents) || 3;
    const subtitle = reason === 'agents-limit'
      ? `You've reached the ${maxAgents}-agent limit on the Agents plan. Workforce24 Teams unlocks unlimited agents and team-wide collaboration — cloud-hosted or run locally, same account, separate product.`
      : reason === 'credits'
        ? 'Out of credits? Workforce24 Teams includes higher limits, unlimited agents, and team collaboration on your existing account — cloud-hosted or run locally.'
        : 'Agents is cloud-hosted. Teams is cloud-hosted or can run locally on the same account. Here is what upgrading unlocks.';
    const url = teamsUrl();
    return `
    <div class="modal-backdrop" data-action="modal-backdrop">
      <div class="modal-card modal-card--upgrade" role="dialog" aria-modal="true" aria-labelledby="teams-title">
        <div class="modal-head">
          <div>
            <p class="eyebrow">Upgrade to Workforce24 Teams</p>
            <h2 id="teams-title">Let your agents <em>work as a team</em></h2>
          </div>
          <button class="icon-btn" type="button" data-action="modal-close" aria-label="Close">${icon('x')}</button>
        </div>
        <p class="modal-sub">${esc(subtitle)}</p>
        <div class="upgrade-grid">
          <div class="upgrade-col">
            <p class="eyebrow">On Agents today</p>
            <h3>Agents</h3>
            <ul class="checklist">
              <li>${icon('check')}Up to ${maxAgents} separate agents — catalog roles or custom-built</li>
              <li>${icon('check')}Private chat, instructions, and apps per agent</li>
              <li>${icon('check')}Shared Brain — knowledge base + memory</li>
              <li>${icon('check')}${appCount} app integrations with per-agent permissions</li>
              <li>${icon('check')}Scheduled &amp; event automations for each agent</li>
              <li>${icon('check')}Cloud-hosted — sign in anywhere, nothing to install or maintain</li>
            </ul>
          </div>
          <div class="upgrade-col upgrade-col--teams">
            <p class="eyebrow">Reasons to upgrade</p>
            <h3>Workforce24 Teams</h3>
            <ul class="checklist checklist--plus">
              <li>${icon('check')}Team Chat — the Team Leader delegates goals across your agents</li>
              <li>${icon('check')}Unlimited agents &amp; team members</li>
              <li>${icon('check')}Multi-step YAML workflows with conditions</li>
              <li>${icon('check')}Step-level execution trail &amp; audit</li>
              <li>${icon('check')}Per-member tool permissions &amp; RBAC</li>
              <li>${icon('check')}SSO, 2FA, and passkeys</li>
              <li>${icon('check')}Cloud-hosted or run locally — hosted by us or on your own machine</li>
              <li>${icon('check')}Same account — upgrade in place and keep your agents</li>
            </ul>
          </div>
        </div>
        <div class="cloud-note">
          ${icon('shield')}
          <p><strong>Cloud-hosted or local.</strong> Agents is cloud-hosted. Teams is cloud-hosted or can run locally on the same account — sign in from anywhere, or self-host when you need.</p>
        </div>
        <div class="upgrade-foot">
          <div class="upgrade-price"><strong>Teams plan</strong><span>Cloud-hosted or run locally, same account, separate product.</span></div>
          <div class="upgrade-actions">
            <button class="btn btn-ghost" type="button" data-action="modal-close">Not now</button>
            ${url ? `<a class="btn btn-primary" href="${esc(url)}" target="_blank" rel="noopener">Continue to Teams ${icon('arrow-up-right')}</a>` : ''}
          </div>
        </div>
      </div>
    </div>`;
  }

  function customAgentModalHtml(m) {
    const editing = Boolean(m.editId);
    const onboarding = m.context === 'onboarding';
    const existing = editing ? (hiredById(m.editId) || rosterById(m.editId) || {}) : {};
    const draft = onboarding && m.editIndex !== undefined ? state.onboardCustomAgents[m.editIndex] : null;
    const src = editing ? existing : (draft || {});
    const name = src.name || '';
    const category = AGENT_CATEGORIES.includes(src.category)
      ? src.category
      : (FOCUS_CATEGORY[state.focus] || 'Operations');
    const desc = src.desc || src.description || '';
    const instructions = src.instructions || '';
    const tone = AGENT_TONES.includes(src.tone) ? src.tone : 'clay';
    const skillsRaw = Array.isArray(src.skills) ? src.skills.join(', ') : String(src.skills || '');
    const allowed = new Set(
      editing
        ? (existing.allowedApps || existing.apps || [])
        : draft
          ? (draft.apps || [])
          : appCatalog().filter((app) => appReadyForAgent(app)).map((app) => app.id),
    );
    // Apps that still need setup are not available to grant until configured in Apps.
    const selectableApps = appCatalog().filter((app) => !appNeedsSetup(app));
    const avatarLetter = (name.trim().slice(0, 1) || 'A').toUpperCase();
    const title = editing
      ? `Edit <em>${esc(name || 'agent')}</em>`
      : (onboarding ? 'Build your own <em>agent</em>' : 'Create your own <em>agent</em>');
    const eyebrow = editing ? 'Edit agent' : (onboarding ? 'Custom agent' : 'New agent');
    const submitLabel = editing ? 'Save changes' : (onboarding ? 'Create & select' : 'Create agent');
    return `
    <div class="modal-backdrop" data-action="modal-backdrop">
      <div class="modal-card modal-card--custom" role="dialog" aria-modal="true" aria-labelledby="custom-agent-title">
        <div class="modal-head">
          <div>
            <p class="eyebrow">${eyebrow}</p>
            <h2 id="custom-agent-title">${title}</h2>
          </div>
          <button class="icon-btn" type="button" data-action="modal-close" aria-label="Close">${icon('x')}</button>
        </div>
        <p class="modal-sub">${editing
          ? 'Update this agent’s briefing, look, and connected app access. Changes apply from the next reply.'
          : 'Create a separate agent with its own name, instructions, and app access. It gets its own chat room and shares your workspace Brain with the rest of your agents.'}</p>
        <form data-form="custom-agent">
          <div class="field-row">
            <label class="field"><span>Agent name</span><input name="name" type="text" maxlength="60" placeholder="e.g. Nova Writer" value="${esc(name)}" required autofocus /></label>
            <label class="field"><span>Category</span>
              <select name="category">${AGENT_CATEGORIES.map((c) => `<option ${c === category ? 'selected' : ''}>${c}</option>`).join('')}</select>
            </label>
          </div>
          <label class="field"><span>What does this agent do?</span><input name="description" type="text" maxlength="400" placeholder="e.g. Writes sharp B2B launch copy from our Brain." value="${esc(desc)}" /></label>
          <label class="field"><span>Briefing (instructions)</span><textarea name="instructions" rows="5" maxlength="8000" placeholder="Tell this agent who it is, how it should write, and what it should always do or avoid. Stored per agent — edit it any time.">${esc(instructions)}</textarea></label>
          <div class="field-row">
            <label class="field"><span>Skills (comma separated)</span><input name="skills" type="text" placeholder="e.g. Copywriting, Editing" value="${esc(skillsRaw)}" /></label>
            <div class="field"><span>Avatar color</span>
              <div class="tone-swatches" role="radiogroup" aria-label="Avatar color">
                ${AGENT_TONES.map((t) => `<label class="tone-swatch tone-${t}" title="${t}"><input type="radio" name="tone" value="${t}" ${t === tone ? 'checked' : ''} /><span>${esc(avatarLetter)}</span></label>`).join('')}
              </div>
            </div>
          </div>
          <div class="field"><span>Apps this agent can use</span>
            <div class="check-grid">
              ${selectableApps.map((app) => {
                const connected = Boolean(app.connected);
                const checked = allowed.has(app.id) && connected;
                return `<label class="check-option ${connected ? '' : 'is-disabled'}"><input type="checkbox" name="apps" value="${esc(app.id)}" ${checked ? 'checked' : ''} ${connected ? '' : 'disabled'} /><span class="app-mark tone-${app.tone}">${esc(app.mark)}</span><span>${esc(app.name)}${connected ? '' : '<span class="check-option-note"> · connect in Apps</span>'}</span></label>`;
              }).join('')}
            </div>
            <p class="field-hint">Only connected apps that are fully set up can be granted here — connect or finish setup in Apps. The agent only gets what you tick.</p>
          </div>
          <div class="modal-actions">
            <button class="btn btn-ghost" type="button" data-action="modal-close">Cancel</button>
            <button class="btn btn-primary" type="submit">${submitLabel}</button>
          </div>
        </form>
      </div>
    </div>`;
  }

  function creditsModalHtml() {
    return `
    <div class="modal-backdrop" data-action="modal-backdrop">
      <div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="credits-title">
        <div class="modal-head">
          <div><p class="eyebrow">Out of credits</p><h2 id="credits-title">You've used your credits</h2></div>
          <button class="icon-btn" type="button" data-action="modal-close" aria-label="Close">${icon('x')}</button>
        </div>
        <p class="modal-sub">Chat replies use ${creditsCost().agent_chat} credits and automation runs ${creditsCost().automation_run}. Start the plan for a monthly credit allowance, or top up credits instantly. Top-up credits never expire.</p>
        <div class="modal-actions">
          <button class="btn btn-ghost" type="button" data-action="modal-close">Not now</button>
          ${state.teamsUrl ? `<button class="btn btn-ghost" type="button" data-action="upgrade-open" data-reason="credits">Upgrade to Teams ${icon('arrow-up-right')}</button>` : ''}
          <button class="btn btn-ghost" type="button" data-action="billing-open">View plan</button>
          <button class="btn btn-primary" type="button" data-action="buy-topup" data-pack="credits-250">Add 250 credits${topupPriceLabel('credits-250') ? ` · ${topupPriceLabel('credits-250')}` : ''}</button>
        </div>
      </div>
    </div>`;
  }

  function runResultModalHtml(m) {
    return `
    <div class="modal-backdrop" data-action="modal-backdrop">
      <div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="run-result-title">
        <div class="modal-head">
          <div><p class="eyebrow">Automation run</p><h2 id="run-result-title">${esc(m.title)}</h2></div>
          <button class="icon-btn" type="button" data-action="modal-close" aria-label="Close">${icon('x')}</button>
        </div>
        <p class="modal-sub">${esc(m.agentName)} replied in ${esc(formatDuration(m.durationMs))} · ${m.charged} credits used</p>
        <div class="card" style="padding:12px 14px;max-height:50vh;overflow:auto">${formatText(m.reply || 'The agent finished the run without a text reply.')}</div>
        <div class="modal-actions">
          <button class="btn btn-ghost" type="button" data-action="modal-close">Close</button>
        </div>
      </div>
    </div>`;
  }

  function openModal(m) {
    state.modal = m;
    renderModal();
  }
  function closeModal() {
    if (state.modal && state.modal.type === 'tour') markTourSeen();
    state.modal = null;
    renderModal();
  }

  /* ------------------------------------------------------------------ */
  /* Navigation & data loading                                           */
  /* ------------------------------------------------------------------ */
  async function refreshWorkspace() {
    const res = await api('/api/bootstrap');
    setWorkspace(res.workspace);
    if (res.user) state.user = res.user;
    if (res.teamsUrl) state.teamsUrl = res.teamsUrl;
    if (res.workforceUrl) state.workforceUrl = res.workforceUrl;
    await Promise.all([loadIntegrationRegistry(), loadAppSecrets()]);
  }

  async function loadAgentChat(agentId) {
    if (state.chatLoading[agentId]) return;
    state.chatLoading[agentId] = true;
    try {
      const res = await api(`/api/agents/${encodeURIComponent(agentId)}/chat`);
      state.chats[agentId] = res.chat;
    } catch (err) {
      toast(err.message || 'Could not load chat');
    } finally {
      state.chatLoading[agentId] = false;
    }
  }

  async function navTo(view) {
    state.view = view;
    state.sidebarOpen = false;
    state.focusComposer = view === 'chat';
    if (view === 'chat') {
      if (!state.activeAgent || !hiredById(state.activeAgent)) state.activeAgent = ws().agents[0] ? ws().agents[0].id : null;
      const agentId = state.activeAgent;
      if (agentId && !state.chats[agentId]) {
        render();
        await loadAgentChat(agentId);
      }
    }
    if (view === 'apps') {
      await Promise.all([loadIntegrationRegistry(), loadAppSecrets()]);
    }
    if (view === 'billing' && ws()) {
      try {
        const res = await api('/api/billing');
        if (res && res.workspace) setWorkspace(res.workspace);
      } catch {
        /* keep the cached billing view */
      }
    }
    render();
  }

  async function openAgent(id) {
    if (!hiredById(id)) return;
    state.activeAgent = id;
    state.view = 'chat';
    state.sidebarOpen = false;
    state.focusComposer = true;
    if (!state.chats[id]) {
      render();
      await loadAgentChat(id);
    }
    render();
  }

  /* ------------------------------------------------------------------ */
  /* Auth flows                                                          */
  /* ------------------------------------------------------------------ */
  async function boot() {
    state.screen = 'loading';
    render();
    try {
      const res = await fetch('/api/bootstrap', { credentials: 'same-origin', headers: { accept: 'application/json' } });
      if (res.status === 401) {
        // Signed-out screens can still link to the separate Teams app.
        try {
          const cfg = await fetch('/api/config', { headers: { accept: 'application/json' } });
          if (cfg.ok) {
            const data = await cfg.json();
            state.teamsUrl = data.teamsUrl || '';
            state.workforceUrl = data.workforceUrl || '';
          }
        } catch {
          // Teams link is optional until sign-in.
        }
        state.screen = 'auth';
        render();
        return;
      }
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not load workspace.');
      state.user = data.user;
      state.teamsUrl = data.teamsUrl || '';
      state.workforceUrl = data.workforceUrl || '';
      setWorkspace(data.workspace);
      await Promise.all([loadIntegrationRegistry(), loadAppSecrets()]);
      enterWorkspaceOrOnboarding();
    } catch (err) {
      state.screen = 'auth';
      state.authError = err instanceof Error ? err.message : 'Could not load workspace.';
      render();
    }
  }

  function enterWorkspaceOrOnboarding() {
    const w = ws();
    // Signed-in users belong to the workspace app, never the auth URLs or the
    // public landing page at `/`.
    const path = String(location.pathname || '/').replace(/\/+$/, '') || '/';
    if (path === '/login' || path === '/signup') {
      try {
        history.replaceState(null, '', '/app');
      } catch {
        /* history unavailable */
      }
    }
    if (!w.onboarded) {
      state.screen = 'onboarding';
      state.onboardStep = 1;
      state.focus = 'marketing';
      state.onboardAgents = [];
      state.onboardCustomAgents = [];
      state.onboardApps = Object.fromEntries(w.apps.map((a) => [a.id, appReadyForAgent(a)]));
      const top = recommendAgents()[0];
      if (top) state.onboardAgents = [top.id];
      render();
      return;
    }
    state.screen = 'app';
    if (!state.activeAgent && w.agents.length) state.activeAgent = w.agents[0].id;
    const currentPath = String(location.pathname || '/').replace(/\/+$/, '') || '/';
    const params = new URLSearchParams(location.search || '');
    const hasCheckoutReturn = params.has('checkout');
    const pendingPlan = state.pendingPlan;
    state.view = (currentPath === '/billing' || hasCheckoutReturn || pendingPlan) ? 'billing' : 'home';
    render();
    if (hasCheckoutReturn) {
      confirmCheckoutFromUrl();
    } else if (pendingPlan) {
      state.pendingPlan = '';
      startCheckout(pendingPlan, currentBillingInterval());
      return;
    } else if (!hasSeenTour() && state.view === 'home') {
      openModal({ type: 'tour', step: 0 });
    }
  }

  async function handleAuth(form) {
    const fd = new FormData(form);
    const username = String(fd.get('username') || '').trim().toLowerCase();
    const password = String(fd.get('password') || '');
    const name = String(fd.get('name') || '').trim();
    const workspace = String(fd.get('workspace') || '').trim();
    const showErr = (msg) => {
      state.authError = msg;
      state.authPending = false;
      render();
    };
    if (!username) return showErr('Enter a username.');
    if (!password) return showErr('Enter your password.');
    if (state.authMode === 'register' && password.length < 12) {
      return showErr('Use at least 12 characters for the password.');
    }
    state.authPending = true;
    state.authError = '';
    // Update the button in place so typed fields keep focus and values while the request runs.
    const submitBtn = form.querySelector('button[type="submit"]');
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = state.authMode === 'login' ? 'Signing in…' : 'Creating workspace…';
    }
    try {
      const path = state.authMode === 'login' ? '/api/auth/login' : '/api/auth/register';
      const body = state.authMode === 'login'
        ? { username, password }
        : { username, password, name: name || undefined, workspaceName: workspace || undefined };
      const res = await api(path, { body });
      state.authPending = false;
      state.drafts = { ...state.drafts, 'auth:username': '', 'auth:workspace': '' };
      state.user = res.user;
      state.teamsUrl = res.teamsUrl || state.teamsUrl;
      state.workforceUrl = res.workforceUrl || state.workforceUrl;
      setWorkspace(res.workspace);
      await Promise.all([loadIntegrationRegistry(), loadAppSecrets()]);
      enterWorkspaceOrOnboarding();
      if (state.screen === 'app') toast('Welcome back!');
    } catch (err) {
      showErr(err.message || 'Could not sign in.');
    }
  }

  async function signOut() {
    try {
      await api('/api/auth/logout', { method: 'POST', body: {} });
    } catch {
      // ignore
    }
    state.user = null;
    state.workspace = null;
    state.chats = {};
    state.view = 'home';
    state.activeAgent = null;
    state.modal = null;
    state.screen = 'auth';
    state.authMode = 'login';
    state.authError = '';
    // Signed-out visitors land on the product website, not the bare login form.
    window.location.assign('/');
  }

  /* ------------------------------------------------------------------ */
  /* Onboarding flows                                                    */
  /* ------------------------------------------------------------------ */
  async function onboardingContinueFromStep1(form) {
    const fd = new FormData(form);
    const name = String(fd.get('workspace') || '').trim();
    state.onboardStep = 2;
    if (!state.onboardAgents.length) {
      const top = recommendAgents()[0];
      if (top) state.onboardAgents = [top.id];
    }
    render();
    if (name && name !== ws().name) {
      try {
        const res = await api('/api/workspace', { method: 'PATCH', body: { name } });
        setWorkspace(res.workspace);
      } catch (err) {
        toast(err.message || 'Could not rename workspace');
      }
    }
  }

  async function finishOnboarding() {
    if (state.onboardBusy) return;
    const agents = state.onboardAgents.slice(0, ws().maxAgents || 3);
    if (!agents.length) return;
    state.onboardBusy = true;
    const apps = { ...state.onboardApps };
    state.screen = 'provisioning';
    render();
    try {
      const res = await api('/api/workspace/onboarding', {
        body: { agents, apps, customAgents: state.onboardCustomAgents },
      });
      state.onboardBusy = false;
      setWorkspace(res.workspace);
      await Promise.all([loadIntegrationRegistry(), loadAppSecrets()]);
      state.screen = 'app';
      const firstAgent = res.workspace.agents[0] ? res.workspace.agents[0].id : null;
      state.activeAgent = firstAgent;
      state.view = firstAgent ? 'chat' : 'home';
      state.focusComposer = true;
      render();
      toast(`Workspace ready — ${res.workspace.agents.length} agent${res.workspace.agents.length === 1 ? '' : 's'} hired`);
      if (state.pendingPlan) {
        const plan = state.pendingPlan;
        state.pendingPlan = '';
        await startCheckout(plan, currentBillingInterval());
        return;
      }
      if (firstAgent) {
        await loadAgentChat(firstAgent);
        render();
      }
      if (!hasSeenTour()) openModal({ type: 'tour', step: 0 });
    } catch (err) {
      state.onboardBusy = false;
      state.screen = 'onboarding';
      state.onboardStep = 3;
      render();
      toast(err.message || 'Could not finish setup');
    }
  }

  /* ------------------------------------------------------------------ */
  /* Agent / app / automation actions                                    */
  /* ------------------------------------------------------------------ */
  async function hireAgent(roleId) {
    const role = rosterById(roleId);
    if (!role) return;
    if (hiredById(roleId)) {
      openAgent(roleId);
      return;
    }
    if (ws().agents.length >= (ws().maxAgents || 3)) {
      openModal({ type: 'teams', reason: 'agents-limit' });
      return;
    }
    if (state.busy.hire) return;
    state.busy.hire = roleId;
    render();
    try {
      const res = await api('/api/workspace/agents', { body: { roleId } });
      state.busy.hire = null;
      setWorkspace(res.workspace);
      render();
      toast(`Hired ${role.name}`);
    } catch (err) {
      state.busy.hire = null;
      render();
      if (err.code === 'agent_limit') {
        openModal({ type: 'teams', reason: 'agents-limit' });
      } else {
        toast(err.message || 'Could not hire agent');
      }
    }
  }

  async function toggleApp(appId) {
    const app = appById(appId);
    if (!app) return;
    const connecting = !app.connected;
    try {
      const res = await api(`/api/workspace/apps/${encodeURIComponent(appId)}`, {
        method: 'PATCH',
        body: { connected: connecting },
      });
      setWorkspace(res.workspace);
      render();
      if (connecting) await loadIntegrationRegistry();
      const needsSetup = connecting && appNeedsSetup(appById(appId));
      if (connecting) render();
      toast(
        `${app.name} ${
          connecting
            ? needsSetup
              ? 'connected — add credentials to finish setup'
              : 'connected'
            : 'disconnected'
        }`,
      );
      if (needsSetup) openModal({ type: 'appConfig', appId });
    } catch (err) {
      toast(err.message || 'Could not update app');
    }
  }

  async function toggleAgentApp(agentId, appId, allowed) {
    try {
      const res = await api(`/api/workspace/agents/${encodeURIComponent(agentId)}/apps`, {
        method: 'PATCH',
        body: { appId, allowed },
      });
      setWorkspace(res.workspace);
      render();
    } catch (err) {
      toast(err.message || 'Could not update app permission');
    }
  }

  async function resetChat(agentId) {
    if (state.busy.chat) return;
    try {
      const res = await api(`/api/agents/${encodeURIComponent(agentId)}/chat/reset`, { method: 'POST', body: {} });
      state.chats[agentId] = res.chat;
      render();
      toast('Started a new chat');
    } catch (err) {
      toast(err.message || 'Could not start a new chat');
    }
  }

  function handleChatError(err) {
    state.pendingChat = null;
    state.busy.chat = null;
    render();
    if (err && (err.code === 'insufficient_credits' || err.status === 402)) {
      openModal({ type: 'credits' });
    } else {
      toast((err && err.message) || 'The agent could not reply.');
    }
  }

  async function sendChat(agentId, text) {
    text = String(text || '').trim();
    if (!text || state.busy.chat) return;
    if (!hiredById(agentId)) return;
    if (creditsLeft() < creditsCost().agent_chat) {
      openModal({ type: 'credits' });
      return;
    }
    if (!state.chats[agentId]) {
      await loadAgentChat(agentId);
      if (!state.chats[agentId]) return;
    }
    state.drafts['chat:' + agentId] = '';
    state.pendingChat = { agentId, userText: text, content: '', status: 'Thinking…', tools: [] };
    state.busy.chat = agentId;
    render();
    try {
      await postSse(`/api/agents/${encodeURIComponent(agentId)}/chat/messages`, { message: text }, {
        status: (p) => {
          if (!state.pendingChat) return;
          state.pendingChat.status = humanizeStatus(p && p.status);
          if (!state.pendingChat.content) scheduleRender();
        },
        text_delta: (p) => {
          if (!state.pendingChat || !p || !p.delta) return;
          state.pendingChat.content += p.delta;
          state.pendingChat.status = '';
          scheduleRender();
        },
        tool_call: (p) => {
          if (!state.pendingChat || !p) return;
          const tc = p.tool_call || p;
          const name = (tc && (tc.name || tc.tool_name)) || 'tool';
          if (state.pendingChat.tools[state.pendingChat.tools.length - 1] !== name) {
            state.pendingChat.tools.push(name);
          }
          scheduleRender();
        },
        done: (p) => {
          state.chats[agentId] = p.chat;
          setWorkspace(p.workspace);
          state.pendingChat = null;
          state.busy.chat = null;
          render();
        },
        error: (p) => {
          const err = new Error((p && p.error) || 'The agent could not reply.');
          err.code = p && p.code;
          err.status = p && p.code === 'insufficient_credits' ? 402 : 500;
          handleChatError(err);
        },
      });
      if (state.busy.chat === agentId) {
        // Stream closed without a done event.
        state.busy.chat = null;
        state.pendingChat = null;
        render();
      }
    } catch (err) {
      handleChatError(err);
    }
  }

  async function runHomeTask(text, agentId) {
    const t = String(text || '').trim();
    if (!t) return;
    const target = agentId && hiredById(agentId)
      ? agentId
      : (ws().agents[0] && ws().agents[0].id);
    if (!target) {
      navTo('marketplace');
      return;
    }
    await openAgent(target);
    await sendChat(target, t);
  }

  async function useTemplate(form) {
    const fd = new FormData(form);
    const tpl = templateById(String(fd.get('template') || ''));
    const choice = String(fd.get('agentId') || '');
    if (!tpl || !choice) return;
    let target = choice;
    if (choice.startsWith('__hire:')) {
      const roleId = choice.slice('__hire:'.length);
      const role = rosterById(roleId);
      if (!role) return;
      if (ws().agents.length >= (ws().maxAgents || 3)) {
        openModal({ type: 'teams', reason: 'agents-limit' });
        return;
      }
      try {
        const res = await api('/api/workspace/agents', { body: { roleId } });
        setWorkspace(res.workspace);
        target = roleId;
        toast(`Hired ${role.name}`);
      } catch (err) {
        if (err.code === 'agent_limit') openModal({ type: 'teams', reason: 'agents-limit' });
        else toast(err.message || 'Could not hire agent');
        return;
      }
    }
    if (!hiredById(target)) {
      toast('Pick an agent first');
      return;
    }
    state.modal = null;
    state.drafts['chat:' + target] = tpl.prompt;
    await openAgent(target);
    const composer = document.querySelector('[data-composer="chat"]');
    if (composer) {
      composer.focus();
      try {
        composer.setSelectionRange(composer.value.length, composer.value.length);
      } catch {
        /* ignore */
      }
    }
    toast('Prompt loaded — edit and send when ready');
  }

  async function submitCustomAgent(form) {
    const fd = new FormData(form);
    const body = {
      name: String(fd.get('name') || '').trim(),
      category: String(fd.get('category') || 'Operations'),
      description: String(fd.get('description') || '').trim(),
      instructions: String(fd.get('instructions') || '').trim(),
      tone: String(fd.get('tone') || 'clay'),
      skills: String(fd.get('skills') || '').trim(),
      apps: fd.getAll('apps').map(String),
    };
    if (!body.name) {
      toast('Give your agent a name.');
      return;
    }
    const modal = state.modal || {};
    if (modal.context === 'onboarding') {
      const def = {
        name: body.name,
        category: body.category,
        description: body.description,
        instructions: body.instructions,
        tone: body.tone,
        skills: body.skills,
        apps: body.apps,
      };
      let index = modal.editIndex;
      if (index === undefined || index === null) {
        const max = ws().maxAgents || 3;
        if (state.onboardAgents.length >= max) {
          toast(`Choose up to ${max} agents for now — you can add more after setup.`);
          return;
        }
        index = state.onboardCustomAgents.length;
        state.onboardCustomAgents.push(def);
      } else {
        state.onboardCustomAgents[index] = def;
      }
      const placeholder = `__custom_${index}`;
      if (!state.onboardAgents.includes(placeholder)) state.onboardAgents.push(placeholder);
      state.modal = null;
      render();
      return;
    }
    try {
      if (modal.editId) {
        const res = await api(`/api/workspace/agents/${encodeURIComponent(modal.editId)}`, {
          method: 'PATCH',
          body,
        });
        setWorkspace(res.workspace);
        state.modal = null;
        render();
        toast(`Updated ${body.name}`);
        return;
      }
      const res = await api('/api/workspace/agents/custom', { body });
      setWorkspace(res.workspace);
      state.modal = null;
      const createdId = res.agent && res.agent.id;
      if (createdId) {
        state.activeAgent = createdId;
        state.view = 'chat';
        state.focusComposer = true;
        render();
        toast(`Created ${body.name} — it's ready to chat`);
        await loadAgentChat(createdId);
        render();
      } else {
        render();
        toast(`Created ${body.name}`);
      }
    } catch (err) {
      if (err.code === 'agent_limit') {
        openModal({ type: 'teams', reason: 'agents-limit' });
      } else {
        toast(err.message || 'Could not save agent');
      }
    }
  }

  async function createAutomation(form) {
    const fd = new FormData(form);
    const body = {
      name: String(fd.get('name') || '').trim(),
      agent: String(fd.get('agent') || ''),
      schedule: String(fd.get('schedule') || ''),
      prompt: String(fd.get('prompt') || '').trim(),
    };
    if (!body.name || !body.prompt) return;
    try {
      const res = await api('/api/automations', { body });
      setWorkspace(res.workspace);
      closeModal();
      render();
      toast('Automation created');
    } catch (err) {
      toast(err.message || 'Could not create automation');
    }
  }

  async function toggleAutomation(id, enabled) {
    try {
      const res = await api(`/api/automations/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: { enabled },
      });
      setWorkspace(res.workspace);
      render();
      const aut = res.automation;
      toast(`${aut.name} ${aut.enabled ? 'enabled' : 'paused'}`);
    } catch (err) {
      toast(err.message || 'Could not update automation');
      render();
    }
  }

  async function deleteAutomation(id) {
    const aut = ws().automations.find((a) => a.id === id);
    try {
      const res = await api(`/api/automations/${encodeURIComponent(id)}`, { method: 'DELETE' });
      setWorkspace(res.workspace);
      render();
      toast(aut ? `Deleted automation “${aut.name}”` : 'Automation deleted');
    } catch (err) {
      toast(err.message || 'Could not delete automation');
    }
  }

  async function runAutomation(id) {
    if (state.busy.aut) return;
    if (creditsLeft() < creditsCost().automation_run) {
      openModal({ type: 'credits' });
      return;
    }
    const aut = ws().automations.find((a) => a.id === id);
    state.busy.aut = id;
    render();
    try {
      const res = await api(`/api/automations/${encodeURIComponent(id)}/run`, { body: {} });
      state.busy.aut = null;
      setWorkspace(res.workspace);
      render();
      openModal({
        type: 'runResult',
        title: (res.automation && res.automation.name) || (aut && aut.name) || 'Automation run',
        agentName: aut ? aut.agentName : 'Agent',
        reply: res.reply,
        credits: res.credits,
        charged: res.charged,
        durationMs: res.durationMs,
      });
    } catch (err) {
      state.busy.aut = null;
      render();
      if (err.code === 'insufficient_credits' || err.status === 402) openModal({ type: 'credits' });
      else toast(err.message || 'Automation run failed');
    }
  }

  async function topUp() {
    try {
      const res = await api('/api/workspace/topup', { body: {} });
      setWorkspace(res.workspace);
      state.modal = null;
      render();
      toast('Added 100 credits');
    } catch (err) {
      toast(err.message || 'Could not add credits');
    }
  }

  function setBillingInterval(interval) {
    state.billingInterval = BILLING_INTERVALS.includes(interval) ? interval : 'annual';
    render();
  }

  function openBilling() {
    state.modal = null;
    navTo('billing');
  }

  async function startCheckout(tier, interval) {
    if (state.billingBusy) return;
    const b = billingInfo();
    if (b && b.subscribed && b.can_manage) {
      return openBillingPortal();
    }
    const key = `plan:${tier}:${interval}`;
    state.billingBusy = key;
    render();
    try {
      const res = await api('/api/billing/checkout', { body: { tier, interval } });
      if (!res.demo && res.url) {
        window.location.assign(res.url);
        return;
      }
      if (res.workspace) setWorkspace(res.workspace);
      state.billingBusy = null;
      if (state.modal && state.modal.type === 'credits') state.modal = null;
      if (state.screen === 'app') state.view = 'billing';
      render();
      const tierInfo = ((res.billing && res.billing.pricing) || []).find((t) => t.id === tier);
      toast(res.demo
        ? `Demo checkout complete — ${tierInfo ? tierInfo.name : tier} plan active`
        : 'Checkout complete');
    } catch (err) {
      state.billingBusy = null;
      render();
      toast(err.message || 'Could not start checkout');
    }
  }

  async function buyTopup(packId) {
    if (state.billingBusy) return;
    state.billingBusy = `topup:${packId}`;
    if (state.screen === 'app') render();
    try {
      const res = await api('/api/billing/checkout', { body: { kind: 'topup', pack_id: packId } });
      if (!res.demo && res.url) {
        window.location.assign(res.url);
        return;
      }
      if (res.workspace) setWorkspace(res.workspace);
      state.billingBusy = null;
      state.modal = null;
      if (state.screen === 'app') state.view = 'billing';
      render();
      const pack = ((res.billing && res.billing.topups) || []).find((p) => p.id === packId);
      toast(pack ? `Added ${formatNumber(pack.credits)} credits — ready to use` : 'Credits added');
    } catch (err) {
      state.billingBusy = null;
      if (state.screen === 'app') render();
      toast(err.message || 'Could not start top-up');
    }
  }

  async function openBillingPortal() {
    if (state.billingBusy) return;
    state.billingBusy = 'portal';
    render();
    try {
      const res = await api('/api/billing/portal', { body: {} });
      if (!res.demo && res.url) {
        window.location.assign(res.url);
        return;
      }
      state.billingBusy = null;
      render();
      toast(res.demo ? 'Demo billing — change or cancel your plan directly on this page' : 'Billing portal ready');
    } catch (err) {
      state.billingBusy = null;
      render();
      toast(err.message || 'Could not open the billing portal');
    }
  }

  async function confirmCheckoutFromUrl() {
    const params = new URLSearchParams(location.search || '');
    const checkout = String(params.get('checkout') || '').toLowerCase();
    if (!checkout) return;
    const sessionId = params.get('session_id') || params.get('sessionId') || '';
    const demo = params.get('demo') === '1';
    const clearBillingUrl = () => {
      try {
        history.replaceState(null, '', '/billing');
      } catch {
        /* history unavailable */
      }
    };
    if (checkout === 'canceled') {
      clearBillingUrl();
      return;
    }
    if (checkout !== 'success') return;
    if (demo || !sessionId) {
      clearBillingUrl();
      return;
    }
    try {
      const res = await api('/api/billing/confirm', { body: { session_id: sessionId } });
      if (res.workspace) setWorkspace(res.workspace);
      clearBillingUrl();
      render();
      toast('Payment received — your account is funded');
    } catch (err) {
      clearBillingUrl();
      toast(err.message || 'Payment submitted — your balance updates in a moment');
      try {
        await refreshWorkspace();
        render();
      } catch {
        /* ignore */
      }
    }
  }

  async function renameWorkspace(form) {
    const name = String(new FormData(form).get('name') || '').trim();
    if (!name) return;
    try {
      const res = await api('/api/workspace', { method: 'PATCH', body: { name } });
      setWorkspace(res.workspace);
      render();
      toast('Workspace renamed');
    } catch (err) {
      toast(err.message || 'Could not rename workspace');
    }
  }

  async function restartSetup() {
    try {
      const res = await api('/api/workspace');
      setWorkspace(res.workspace);
      state.onboardStep = 1;
      state.onboardCustomAgents = [];
      state.onboardAgents = ws().agents.filter((a) => !a.custom).map((a) => a.id);
      state.onboardApps = Object.fromEntries(ws().apps.map((a) => [a.id, appReadyForAgent(a)]));
      state.screen = 'onboarding';
      render();
    } catch (err) {
      toast(err.message || 'Could not reload workspace');
    }
  }

  function toggleTheme() {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem('wf24-theme', next);
    } catch {
      /* ignore */
    }
    render();
  }

  /* ------------------------------------------------------------------ */
  /* Actions & events                                                    */
  /* ------------------------------------------------------------------ */
  const ACTIONS = {
    'auth-switch': () => {
      state.authMode = state.authMode === 'login' ? 'register' : 'login';
      state.authError = '';
      try {
        history.replaceState(null, '', state.authMode === 'login' ? '/login' : '/signup');
      } catch {
        /* history unavailable */
      }
      render();
    },
    'onboard-focus': (el) => {
      state.focus = el.dataset.focus;
      if (!state.onboardAgents.length) {
        const top = recommendAgents()[0];
        if (top) state.onboardAgents = [top.id];
      }
      render();
    },
    'onboard-back': () => {
      state.onboardStep = Math.max(1, state.onboardStep - 1);
      render();
    },
    'onboard-next': () => {
      if (state.onboardStep === 2 && !state.onboardAgents.length) return;
      state.onboardStep = Math.min(3, state.onboardStep + 1);
      render();
    },
    'onboard-toggle-agent': (el) => {
      const id = el.dataset.agent;
      const idx = state.onboardAgents.indexOf(id);
      if (idx >= 0) {
        state.onboardAgents.splice(idx, 1);
      } else {
        const max = ws().maxAgents || 3;
        if (state.onboardAgents.length >= max) {
          toast(`Choose up to ${max} agents for now — you can hire more later.`);
          return;
        }
        state.onboardAgents.push(id);
      }
      render();
    },
    'onboard-toggle-app': (el) => {
      const id = el.dataset.app;
      state.onboardApps[id] = !state.onboardApps[id];
      render();
    },
    'onboard-finish': () => finishOnboarding(),
    'onboard-skip': () => {
      if (!state.onboardAgents.length) {
        const top = recommendAgents()[0];
        if (top) state.onboardAgents = [top.id];
      }
      finishOnboarding();
    },
    'open-sidebar': () => {
      state.sidebarOpen = true;
      render();
    },
    'close-sidebar': () => {
      if (state.sidebarOpen) {
        state.sidebarOpen = false;
        render();
      }
    },
    nav: (el) => navTo(el.dataset.view),
    'open-agent': (el) => openAgent(el.dataset.agent),
    'upgrade-open': (el) => openModal({ type: 'teams', reason: el.dataset.reason || '' }),
    'hire-more': () => {
      if (ws().agents.length >= (ws().maxAgents || 3)) {
        openModal({ type: 'teams', reason: 'agents-limit' });
      } else {
        navTo('marketplace');
      }
    },
    'custom-agent-new': () => openModal({
      type: 'customAgent',
      context: state.screen === 'onboarding' ? 'onboarding' : 'app',
    }),
    'edit-agent': (el) => openModal({ type: 'customAgent', editId: el.dataset.agent }),
    'edit-custom-draft': (el) => openModal({
      type: 'customAgent',
      context: 'onboarding',
      editIndex: Number(el.dataset.index),
    }),
    'use-prompt': (el) => sendChat(el.dataset.agent, el.dataset.prompt),
    'home-prompt': (el) => {
      const sel = document.querySelector('select[name="agentId"]');
      runHomeTask(el.dataset.prompt, el.dataset.agent || (sel ? sel.value : ''));
    },
    'template-cat': (el) => {
      state.templateCat = el.dataset.cat;
      render();
    },
    'template-use': (el) => openModal({ type: 'template', templateId: el.dataset.template }),
    'tour-open': () => openModal({ type: 'tour', step: 0 }),
    'tour-next': () => {
      const step = Math.min(TOUR_STEPS.length - 1, ((state.modal && Number(state.modal.step)) || 0) + 1);
      state.modal = { type: 'tour', step };
      renderModal();
    },
    'tour-back': () => {
      const step = Math.max(0, ((state.modal && Number(state.modal.step)) || 0) - 1);
      state.modal = { type: 'tour', step };
      renderModal();
    },
    'tour-finish': () => closeModal(),
    'brain-delete': async (el) => {
      const { id, scope, member } = el.dataset;
      try {
        const q = scope === 'member' && member ? `?memberId=${encodeURIComponent(member)}` : '';
        const res = await api(`/api/brain/${encodeURIComponent(scope)}/${encodeURIComponent(id)}${q}`, { method: 'DELETE' });
        setWorkspace(res.workspace);
        render();
        toast('Removed from Brain');
      } catch (err) {
        toast(err.message || 'Could not remove memory');
      }
    },
    'brain-new': () => {
      const input = document.querySelector('[data-brain-title]');
      if (input) {
        input.scrollIntoView({ behavior: 'smooth', block: 'center' });
        input.focus();
      }
    },
    'new-automation': () => openModal({ type: 'newAutomation' }),
    'automation-run': (el) => runAutomation(el.dataset.id),
    'automation-delete': (el) => deleteAutomation(el.dataset.id),
    'market-cat': (el) => {
      state.marketCat = el.dataset.cat;
      render();
    },
    'hire-agent': (el) => hireAgent(el.dataset.agent),
    'configure-app': async (el) => {
      const appId = el.dataset.app;
      if (!appById(appId)) return;
      openModal({ type: 'appConfig', appId });
      await Promise.all([loadIntegrationRegistry(), loadAppSecrets()]);
      if (state.screen === 'app' && state.view === 'apps') render();
      else renderModal();
    },
    'toggle-app': (el) => toggleApp(el.dataset.app),
    'modal-close': () => closeModal(),
    'billing-open': () => openBilling(),
    'billing-interval': (el) => setBillingInterval(el.dataset.interval),
    'billing-checkout': (el) => startCheckout(el.dataset.tier, el.dataset.interval),
    'buy-topup': (el) => buyTopup(el.dataset.pack),
    'billing-portal': () => openBillingPortal(),
    topup: () => topUp(),
    'theme-toggle': () => toggleTheme(),
    'onboard-restart': () => restartSetup(),
    'refresh-workspace': async () => {
      try {
        await refreshWorkspace();
        render();
        toast('Workspace refreshed');
      } catch (err) {
        toast(err.message || 'Could not refresh');
      }
    },
    'sign-out': () => signOut(),
    'reset-chat': (el) => resetChat(el.dataset.agent),
  };

  const modalRoot = document.getElementById('modal-root');
  if (modalRoot) {
    modalRoot.addEventListener('click', async (e) => {
      if (!integrationRegistry) return;
      const target = e.target instanceof Element ? e.target : null;
      if (!target) return;
      if (!target.closest('[data-team-app-validate]') && !target.closest('[data-save-team-app-config]')) {
        return;
      }
      await integrationRegistry.handleTeamAppConfigClick(e, {
        onSaved: async (appId, result, message) => {
          if (result && result.configured) state.appSecrets = result.configured;
          else await loadAppSecrets();
          if (state.screen === 'app' && state.view === 'apps') render();
          else renderModal();
          toast(message || 'App credentials saved');
        },
      });
    });
  }

  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-action]');
    if (!el) return;
    const fn = ACTIONS[el.dataset.action];
    if (!fn) return;
    if (el.dataset.action === 'modal-backdrop') {
      if (e.target === el) closeModal();
      return;
    }
    if (el.tagName === 'A') return; // let real links (e.g. Teams UI) open normally
    e.preventDefault();
    fn(el, e);
  });

  document.addEventListener('change', (e) => {
    const el = e.target.closest('[data-change]');
    if (!el) return;
    if (el.dataset.change === 'agent-app') {
      toggleAgentApp(el.dataset.agent, el.dataset.app, el.checked);
    }
    if (el.dataset.change === 'automation-toggle') {
      toggleAutomation(el.dataset.id, el.checked);
    }
    if (el.dataset.change === 'template-agent') {
      const btn = document.getElementById('template-submit');
      if (btn) btn.textContent = templateSubmitLabel(el.value);
    }
  });

  document.addEventListener('submit', async (e) => {
    const form = e.target.closest('[data-form]');
    if (!form) return;
    e.preventDefault();
    const kind = form.dataset.form;
    if (kind === 'auth') {
      handleAuth(form);
      return;
    }
    if (kind === 'onboard-1') {
      onboardingContinueFromStep1(form);
      return;
    }
    if (kind === 'chat') {
      const id = state.activeAgent;
      if (id) sendChat(id, state.drafts['chat:' + id] || '');
      return;
    }
    if (kind === 'home-task') {
      const fd = new FormData(form);
      const val = String(fd.get('task') || '').trim();
      const agentId = String(fd.get('agentId') || '');
      if (val) runHomeTask(val, agentId);
      return;
    }
    if (kind === 'custom-agent') {
      submitCustomAgent(form);
      return;
    }
    if (kind === 'template-use') {
      useTemplate(form);
      return;
    }
    if (kind === 'brain-add') {
      const fd = new FormData(form);
      const title = String(fd.get('title') || '').trim();
      const body = String(fd.get('body') || '').trim();
      const tags = String(fd.get('tags') || '').trim();
      if (!title || !body) return;
      try {
        const res = await api('/api/brain', { body: { title, content: body, tags, scope: 'team' } });
        setWorkspace(res.workspace);
        render();
        toast('Saved to Brain — every agent can use it');
      } catch (err) {
        toast(err.message || 'Could not save memory');
      }
      return;
    }
    if (kind === 'automation-create') {
      createAutomation(form);
      return;
    }
    if (kind === 'workspace-rename') {
      renameWorkspace(form);
    }
  });

  document.addEventListener('input', (e) => {
    const t = e.target;
    if (!t || !t.dataset) return;
    if (t.dataset.draft !== undefined) state.drafts[t.dataset.draft] = t.value;
    if (t.matches && t.matches('[data-composer]')) {
      t.style.height = 'auto';
      t.style.height = Math.min(t.scrollHeight, 140) + 'px';
    }
    if (t.dataset.filter === 'brain') applyBrainFilter();
    if (t.dataset.filter === 'market') applyMarketFilter();
    if (t.dataset.filter === 'template') applyTemplateFilter();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && state.modal) {
      closeModal();
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey && e.target && e.target.matches && e.target.matches('[data-composer]')) {
      e.preventDefault();
      const form = e.target.closest('form');
      if (form && form.requestSubmit) form.requestSubmit();
    }
  });

  /* ------------------------------------------------------------------ */
  /* After render: scroll, focus, filters                                */
  /* ------------------------------------------------------------------ */
  function afterRender() {
    if (state.screen === 'auth' && state.authError) {
      const pw = document.querySelector('.auth-card input[name="password"]');
      if (pw) pw.focus({ preventScroll: true });
    }
    if (state.view === 'chat') {
      const m = document.getElementById('messages');
      if (m) m.scrollTop = m.scrollHeight;
    }
    if (state.view === 'marketplace') applyMarketFilter();
    if (state.view === 'templates') applyTemplateFilter();
    if (state.view === 'brain') applyBrainFilter();
    document.querySelectorAll('[data-composer]').forEach((t) => {
      t.style.height = 'auto';
      t.style.height = Math.min(t.scrollHeight, 140) + 'px';
    });
    if (state.focusComposer) {
      state.focusComposer = false;
      const c = document.querySelector('[data-composer]');
      if (c && window.innerWidth > 620 && !c.disabled) {
        c.focus({ preventScroll: true });
        try {
          c.setSelectionRange(c.value.length, c.value.length);
        } catch {
          /* ignore */
        }
      }
    }
  }

  /* ------------------------------------------------------------------ */
  /* Boot                                                                */
  /* ------------------------------------------------------------------ */
  try {
    const savedTheme = localStorage.getItem('wf24-theme');
    if (savedTheme === 'dark' || savedTheme === 'light') document.documentElement.dataset.theme = savedTheme;
  } catch {
    /* ignore */
  }
  if (!document.documentElement.dataset.theme) document.documentElement.dataset.theme = 'light';

  boot();
})();
