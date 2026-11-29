/**
 * SRS Financial Solutions — Core Client-Side Controller
 * Handles Supabase Branding Sync, Auth UI, Floating Contact Actions,
 * Lead Enquiry Popup, Service/Loan Enquiries, Comparison Tray & Search.
 */
(function () {
  'use strict';

  const esc = (v) => (window.SRSSupabase ? window.SRSSupabase.escapeHtml(v) : String(v ?? '').replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m])));

  const DEFAULT_SETTINGS = {
    website_name: 'SRS Financial Solutions',
    tagline: 'Empowering peoples with Smart Financial Solutions',
    logo_url: 'assets/images/logo.png',
    favicon_url: 'assets/images/favicon.png',
    primary_color: '#0F2544',
    secondary_color: '#1D4ED8',
    accent_color: '#059669',
    contact_number: '+91 94520 00000',
    whatsapp_number: '+91 94520 00000',
    business_email: 'contact@srsfinancial.in',
    support_email: 'support@srsfinancial.in',
    office_address: '1st Floor D90, Avanta Tower, Vibhuti Khand, Gomti Nagar, Lucknow, Uttar Pradesh 226010, IN',
    footer_text: '© 2025-2026 SRS Financial Solutions. Lucknow, Uttar Pradesh. All rights reserved.',
    disclaimer_text: 'SRS Financial Solutions provides bank statement analytics, financial documentation support, and loan assistance. Displayed financial institution names represent banks and NBFCs we work with or support and do not imply formal endorsement or guaranteed loan sanction.',
    partner_count_label: '250+ Banking & Financial Partners',
    partner_disclaimer: 'Banks & Financial Institutions We Work With / Support',
    show_contact_popup: true,
    popup_delay_ms: 4500
  };

  let activeSettings = Object.assign({}, DEFAULT_SETTINGS);
  let comparedProducts = [];

  document.addEventListener('DOMContentLoaded', async () => {
    initNavbar();
    initDashSidebar();
    initGlobalModals();
    initSearch();
    initDiscoveryTabs();
    initComparisonTray();

    await loadAndApplyWebsiteSettings();
    injectFloatingContacts();
    await initAuthUI();
    initLeadEnquiryPopup();
    initDynamicPublicSections();
  });

  function isSubdirPage() {
    const p = window.location.pathname;
    return p.includes('/admin/') || p.includes('/dashboard/');
  }

  function resolveAssetUrl(url) {
    if (!url) return '';
    if (/^https?:\/\//i.test(url) || url.startsWith('data:') || url.startsWith('/')) return url;
    return isSubdirPage() ? '../' + url : url;
  }

  /* ==========================================================================
     1. SUPABASE WEBSITE SETTINGS & BRANDING SYNC
     ========================================================================== */
  async function loadAndApplyWebsiteSettings() {
    if (window.SRSSupabase && window.SRSSupabase.isConfigured()) {
      try {
        const s = await window.SRSSupabase.getWebsiteSettings();
        if (s) activeSettings = Object.assign({}, DEFAULT_SETTINGS, s);
      } catch (err) {
        console.warn('Using default site settings fallback:', err?.message || err);
      }
    }
    applyBrandingToDOM(activeSettings);
  }

  function applyBrandingToDOM(s) {
    const root = document.documentElement;
    if (s.primary_color) root.style.setProperty('--fb-primary', s.primary_color);
    if (s.secondary_color) root.style.setProperty('--srs-blue', s.secondary_color);
    if (s.accent_color) root.style.setProperty('--fb-green', s.accent_color);

    // Update logos & favicons dynamically
    if (s.logo_url) {
      const resolvedLogo = resolveAssetUrl(s.logo_url);
      document.querySelectorAll('.srs-logo-img, .srs-logo-footer, .srs-logo-dash').forEach(img => {
        img.src = resolvedLogo;
        img.alt = s.website_name || 'SRS Financial Solutions';
      });
    }
    if (s.favicon_url) {
      const resolvedFav = resolveAssetUrl(s.favicon_url);
      document.querySelectorAll('link[rel="icon"]').forEach(l => { l.href = resolvedFav; });
    }

    // Dynamic text bindings via data-srs-bind attributes
    document.querySelectorAll('[data-srs-bind="website_name"]').forEach(el => { el.textContent = s.website_name; });
    document.querySelectorAll('[data-srs-bind="tagline"]').forEach(el => { el.textContent = s.tagline; });
    document.querySelectorAll('[data-srs-bind="contact_number"]').forEach(el => { el.textContent = s.contact_number; });
    document.querySelectorAll('[data-srs-bind="business_email"]').forEach(el => { el.textContent = s.business_email; });
    document.querySelectorAll('[data-srs-bind="office_address"]').forEach(el => { el.textContent = s.office_address; });
    document.querySelectorAll('[data-srs-bind="footer_text"]').forEach(el => { el.textContent = s.footer_text; });
    document.querySelectorAll('[data-srs-bind="disclaimer_text"]').forEach(el => { el.textContent = s.disclaimer_text; });
    document.querySelectorAll('[data-srs-bind="partner_count_label"]').forEach(el => { el.textContent = s.partner_count_label; });
    document.querySelectorAll('[data-srs-bind="partner_disclaimer"]').forEach(el => { el.textContent = s.partner_disclaimer; });

    // Contact links
    const telDigits = String(s.contact_number || '').replace(/[^\d+]/g, '');
    const waDigits = String(s.whatsapp_number || s.contact_number || '').replace(/\D/g, '');
    document.querySelectorAll('[data-srs-tel]').forEach(a => {
      if (telDigits) a.href = `tel:${telDigits}`;
    });
    document.querySelectorAll('[data-srs-wa]').forEach(a => {
      if (waDigits) {
        const msg = encodeURIComponent(`Hello ${s.website_name || 'SRS Financial Solutions'}, I would like assistance with bank statement analysis / loan enquiry.`);
        a.href = `https://wa.me/${waDigits}?text=${msg}`;
      }
    });
    document.querySelectorAll('[data-srs-email]').forEach(a => {
      if (s.business_email) a.href = `mailto:${s.business_email}`;
    });

    // Homepage hero CMS bindings (only apply on index page when non-empty)
    if (s.hero_heading) {
      const hh = document.getElementById('cmsHeroHeading');
      if (hh) hh.textContent = s.hero_heading;
    }
    if (s.hero_description) {
      const hd = document.getElementById('cmsHeroDescription');
      if (hd) hd.textContent = s.hero_description;
    }
    if (s.hero_cta_primary_text) {
      const hp = document.getElementById('cmsHeroCtaPrimary');
      if (hp) {
        hp.innerHTML = `${esc(s.hero_cta_primary_text)} <i class="fa-solid fa-arrow-right ms-1"></i>`;
        if (s.hero_cta_primary_url) hp.href = s.hero_cta_primary_url;
      }
    }
    if (s.hero_cta_secondary_text) {
      const hs = document.getElementById('cmsHeroCtaSecondary');
      if (hs) {
        hs.textContent = s.hero_cta_secondary_text;
        if (s.hero_cta_secondary_url) hs.href = s.hero_cta_secondary_url;
      }
    }

    // Apply SEO meta overrides on homepage if configured
    const isHome = !isSubdirPage() && (window.location.pathname.endsWith('/') || window.location.pathname.endsWith('index.html'));
    if (isHome && s.seo_title) {
      document.title = s.seo_title;
    }
    if (isHome && s.seo_description) {
      const metaDesc = document.querySelector('meta[name="description"]');
      if (metaDesc) metaDesc.setAttribute('content', s.seo_description);
    }
  }

  /* ==========================================================================
     2. FLOATING WHATSAPP & CALL BUTTONS
     ========================================================================== */
  function injectFloatingContacts() {
    if (isSubdirPage()) return; // Keep Admin/Customer sidebars clean
    if (document.getElementById('srsFloatingContacts')) return;

    const telDigits = String(activeSettings.contact_number || '+919452000000').replace(/[^\d+]/g, '');
    const waDigits = String(activeSettings.whatsapp_number || activeSettings.contact_number || '919452000000').replace(/\D/g, '');
    const waText = encodeURIComponent(`Hello ${activeSettings.website_name || 'SRS Financial Solutions'}, I would like to enquire about Bank Statement Analysis / Loan Assistance.`);

    const dock = document.createElement('div');
    dock.id = 'srsFloatingContacts';
    dock.className = 'srs-floating-contacts';
    dock.setAttribute('aria-label', 'Quick contact channels');
    dock.innerHTML = `
      <a href="https://wa.me/${esc(waDigits)}?text=${waText}" target="_blank" rel="noopener noreferrer"
         class="srs-float-btn srs-float-wa" aria-label="Chat on WhatsApp (${esc(activeSettings.whatsapp_number)})"
         title="WhatsApp Support">
        <i class="fa-brands fa-whatsapp"></i>
        <span class="srs-float-label">WhatsApp</span>
      </a>
      <a href="tel:${esc(telDigits)}"
         class="srs-float-btn srs-float-call" aria-label="Call ${esc(activeSettings.contact_number)}"
         title="Call ${esc(activeSettings.contact_number)}">
        <i class="fa-solid fa-phone"></i>
        <span class="srs-float-label">Call Us</span>
      </a>
    `;
    document.body.appendChild(dock);
  }

  /* ==========================================================================
     3. CENTERED VISITOR CONTACT LEAD POPUP (SESSION-SCOPED + SUPABASE)
     ========================================================================== */
  function initLeadEnquiryPopup() {
    if (isSubdirPage()) return;
    if (window.location.pathname.endsWith('login.html') || window.location.pathname.endsWith('register.html')) return;
    if (!activeSettings.show_contact_popup) return;

    const dismissed = sessionStorage.getItem('srs_lead_popup_dismissed') === '1';
    const submitted = sessionStorage.getItem('srs_lead_popup_submitted') === '1';
    if (dismissed || submitted) return;

    const delay = Number(activeSettings.popup_delay_ms) || 4500;
    window.setTimeout(() => {
      if (sessionStorage.getItem('srs_lead_popup_dismissed') === '1') return;
      // Do not overlap if another Bootstrap modal is currently open
      if (document.querySelector('.modal.show')) return;
      showLeadEnquiryModal('popup');
    }, delay);
  }

  function showLeadEnquiryModal(source = 'popup', preselectedService = '') {
    if (typeof bootstrap === 'undefined') return;
    let modalEl = document.getElementById('srsLeadEnquiryModal');
    if (!modalEl) {
      modalEl = document.createElement('div');
      modalEl.id = 'srsLeadEnquiryModal';
      modalEl.className = 'modal fade';
      modalEl.tabIndex = -1;
      modalEl.setAttribute('aria-labelledby', 'srsLeadPopupTitle');
      modalEl.setAttribute('aria-hidden', 'true');
      modalEl.innerHTML = `
        <div class="modal-dialog modal-dialog-centered">
          <div class="modal-content border-0 shadow-lg" style="border-radius: 18px; overflow: hidden;">
            <div class="modal-header text-white px-4 py-3" style="background: linear-gradient(135deg, #0F2544 0%, #1E3A8A 100%);">
              <div>
                <h5 class="modal-title fw-bold mb-0 text-white" id="srsLeadPopupTitle">
                  <i class="fa-solid fa-headset me-2 text-info"></i>Request Financial & Loan Assistance
                </h5>
                <small class="text-white-50">Speak with an SRS Financial Solutions specialist</small>
              </div>
              <button type="button" class="btn-close btn-close-white" data-bs-dismiss="modal" aria-label="Close popup"></button>
            </div>
            <div class="modal-body p-4">
              <form id="srsPopupLeadForm" novalidate>
                <!-- Honeypot spam trap -->
                <input type="text" name="website_url" id="popupLeadHoneypot" class="d-none" tabindex="-1" autocomplete="off" aria-hidden="true">
                <input type="hidden" id="popupLeadSource" value="${esc(source)}">
                <input type="hidden" id="popupLeadOpenedAt" value="${Date.now()}">

                <div class="mb-3">
                  <label class="fb-form-label" for="popupLeadName">Full Name <span class="text-danger">*</span></label>
                  <input type="text" class="fb-form-control" id="popupLeadName" placeholder="Enter your full name" required minlength="2" maxlength="120">
                </div>
                <div class="row g-2 mb-3">
                  <div class="col-sm-6">
                    <label class="fb-form-label" for="popupLeadMobile">Mobile Number <span class="text-danger">*</span></label>
                    <input type="tel" class="fb-form-control" id="popupLeadMobile" placeholder="+91 98XXXXXXXX" required maxlength="20">
                  </div>
                  <div class="col-sm-6">
                    <label class="fb-form-label" for="popupLeadEmail">Email Address <span class="text-danger">*</span></label>
                    <input type="email" class="fb-form-control" id="popupLeadEmail" placeholder="name@example.com" required maxlength="180">
                  </div>
                </div>
                <div class="mb-3">
                  <label class="fb-form-label" for="popupLeadService">Service Interested In <span class="text-danger">*</span></label>
                  <select class="fb-form-select" id="popupLeadService" required>
                    <option value="">Select a service...</option>
                    <option value="Bank Statement Analysis">Bank Statement Analysis</option>
                    <option value="Loan Against Property">Loan Against Property</option>
                    <option value="Property Purchase Loan">Property Purchase Loan</option>
                    <option value="Cash Flow & Documentation Support">Cash Flow & Documentation Support</option>
                    <option value="Business Loan / Working Capital">Business Loan / Working Capital</option>
                    <option value="Personal Loan">Personal Loan</option>
                    <option value="Other Financial Service">Other Financial Service</option>
                  </select>
                </div>
                <div class="mb-3">
                  <label class="fb-form-label" for="popupLeadMessage">Message <span class="text-danger">*</span></label>
                  <textarea class="fb-form-control" id="popupLeadMessage" rows="3" placeholder="Briefly tell us how we can assist you..." required minlength="5" maxlength="2000"></textarea>
                </div>

                <div id="popupLeadFeedback" class="alert d-none py-2 small mb-3" role="alert"></div>

                <div class="d-flex justify-content-end gap-2">
                  <button type="button" class="btn btn-light border" data-bs-dismiss="modal">Close</button>
                  <button type="submit" class="fb-btn-primary" id="popupLeadSubmitBtn">
                    Submit Enquiry <i class="fa-solid fa-paper-plane ms-1"></i>
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      `;
      document.body.appendChild(modalEl);

      modalEl.addEventListener('hidden.bs.modal', () => {
        sessionStorage.setItem('srs_lead_popup_dismissed', '1');
      });

      const form = modalEl.querySelector('#srsPopupLeadForm');
      form.addEventListener('submit', handlePopupLeadSubmit);
    }

    const srcEl = modalEl.querySelector('#popupLeadSource');
    const openedEl = modalEl.querySelector('#popupLeadOpenedAt');
    const svcEl = modalEl.querySelector('#popupLeadService');
    const fbEl = modalEl.querySelector('#popupLeadFeedback');
    if (srcEl) srcEl.value = source;
    if (openedEl) openedEl.value = String(Date.now());
    if (fbEl) fbEl.classList.add('d-none');
    if (svcEl && preselectedService) {
      const opt = Array.from(svcEl.options).find(o => o.value.toLowerCase() === preselectedService.toLowerCase());
      if (opt) svcEl.value = opt.value;
    }

    bootstrap.Modal.getOrCreateInstance(modalEl).show();
  }

  window.openServiceEnquiryModal = function (serviceName = '', source = 'financial_work') {
    showLeadEnquiryModal(source, serviceName);
  };

  async function handlePopupLeadSubmit(e) {
    e.preventDefault();
    const form = e.target;
    const btn = document.getElementById('popupLeadSubmitBtn');
    const fb = document.getElementById('popupLeadFeedback');
    const honeypot = document.getElementById('popupLeadHoneypot')?.value || '';
    const openedAt = Number(document.getElementById('popupLeadOpenedAt')?.value || 0);

    // Anti-spam minimum dwell check (1.2 seconds)
    if (honeypot || (openedAt && Date.now() - openedAt < 1200)) {
      if (fb) {
        fb.className = 'alert alert-danger py-2 small mb-3';
        fb.textContent = 'Please review your details and submit manually.';
        fb.classList.remove('d-none');
      }
      return;
    }

    const payload = {
      full_name: document.getElementById('popupLeadName').value,
      mobile: document.getElementById('popupLeadMobile').value,
      email: document.getElementById('popupLeadEmail').value,
      service_interested: document.getElementById('popupLeadService').value,
      message: document.getElementById('popupLeadMessage').value,
      source: document.getElementById('popupLeadSource')?.value || 'popup',
      honeypot
    };

    if (btn) {
      btn.disabled = true;
      btn.innerHTML = '<span class="spinner-border spinner-border-sm me-1"></span> Sending...';
    }

    try {
      await window.SRSSupabase.submitContactLead(payload);
      sessionStorage.setItem('srs_lead_popup_submitted', '1');
      sessionStorage.setItem('srs_lead_popup_dismissed', '1');
      if (fb) {
        fb.className = 'alert alert-success py-2 small mb-3';
        fb.innerHTML = '<i class="fa-solid fa-circle-check me-1"></i> Thank you! Your enquiry has been saved securely. Our advisor will reach out soon.';
        fb.classList.remove('d-none');
      }
      form.reset();
      showToast('Enquiry submitted successfully!', 'success');
      setTimeout(() => {
        const inst = bootstrap.Modal.getInstance(document.getElementById('srsLeadEnquiryModal'));
        if (inst) inst.hide();
      }, 1400);
    } catch (err) {
      if (fb) {
        fb.className = 'alert alert-danger py-2 small mb-3';
        fb.textContent = err?.message || 'Unable to submit enquiry. Please verify all fields and try again.';
        fb.classList.remove('d-none');
      }
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = 'Submit Enquiry <i class="fa-solid fa-paper-plane ms-1"></i>';
      }
    }
  }

  /* ==========================================================================
     4. DYNAMIC CMS SECTIONS (FINANCIAL WORK, HOUSING LOANS, PARTNERS, FAQS)
     ========================================================================== */
  async function initDynamicPublicSections() {
    if (!window.SRSSupabase || !window.SRSSupabase.isConfigured()) return;

    // Financial Work Cards
    const fwContainer = document.getElementById('financialWorkGrid');
    if (fwContainer) {
      try {
        const items = await window.SRSSupabase.getServices('financial_work');
        if (items.length) renderFinancialWorkCards(fwContainer, items);
      } catch (err) {
        console.warn('Could not load financial_work services:', err?.message);
      }
    }

    // Housing Loan Cards
    const hlContainer = document.getElementById('housingLoansGrid');
    if (hlContainer) {
      try {
        const items = await window.SRSSupabase.getServices('housing_loan');
        if (items.length) renderHousingLoanCards(hlContainer, items);
      } catch (err) {
        console.warn('Could not load housing_loan services:', err?.message);
      }
    }

    // Lending Partners Grid
    const partnersGrid = document.getElementById('lendingPartnersGrid');
    if (partnersGrid) {
      try {
        const partners = await window.SRSSupabase.getLendingPartners();
        if (partners.length) renderLendingPartners(partnersGrid, partners);
      } catch (err) {
        console.warn('Could not load lending partners:', err?.message);
      }
    }

    // FAQs Section (Homepage preview or Full FAQ page)
    const faqContainer = document.getElementById('dynamicFaqAccordion');
    if (faqContainer) {
      try {
        const faqs = await window.SRSSupabase.getFaqs();
        if (faqs.length) renderFaqSection(faqs);
      } catch (err) {
        console.warn('Could not load FAQs:', err?.message);
      }
    }
  }

  function renderFinancialWorkCards(container, services) {
    container.innerHTML = services.map(s => {
      const meta = s.meta_json || {};
      const href = meta.href ? esc(meta.href) : null;
      const learnBtn = href
        ? `<a href="${href}" class="btn btn-sm btn-outline-primary fw-semibold">Learn More <i class="fa-solid fa-arrow-right ms-1"></i></a>`
        : `<button type="button" class="btn btn-sm btn-outline-primary fw-semibold" onclick="openServiceDetailModal('${esc(s.slug)}')">Learn More <i class="fa-solid fa-arrow-right ms-1"></i></button>`;
      return `
        <div class="col">
          <div class="card h-100 border shadow-sm p-4 srs-service-card">
            <div class="srs-service-icon mb-3"><i class="${esc(s.icon_class || 'fa-solid fa-briefcase')}"></i></div>
            <h5 class="fw-bold text-navy mb-2">${esc(s.title)}</h5>
            <p class="text-muted small mb-4 flex-grow-1">${esc(s.short_description)}</p>
            <div class="d-flex flex-wrap gap-2 mt-auto">
              ${learnBtn}
              <button type="button" class="btn btn-sm fb-btn-primary" onclick="openServiceEnquiryModal('${esc(s.title)}', 'financial_work')">
                ${esc(s.cta_label || 'Enquire Now')}
              </button>
            </div>
          </div>
        </div>
      `;
    }).join('');
    window.__SRS_SERVICES_MAP__ = Object.fromEntries(services.map(s => [s.slug, s]));
  }

  window.openServiceDetailModal = function (slug) {
    const s = (window.__SRS_SERVICES_MAP__ || {})[slug];
    if (!s) return;
    const benefits = Array.isArray(s.benefits) ? s.benefits : [];
    showModal('serviceDetailModal', {
      title: `<i class="${esc(s.icon_class || 'fa-solid fa-briefcase')} text-primary me-2"></i>${esc(s.title)}`,
      body: `
        <p class="text-muted mb-3">${esc(s.full_description || s.short_description)}</p>
        ${benefits.length ? `<h6 class="fw-bold text-navy mb-2">Key Highlights</h6><ul class="small text-muted mb-4">${benefits.map(b => `<li class="mb-1">${esc(b)}</li>`).join('')}</ul>` : ''}
        <div class="d-flex justify-content-end gap-2">
          <button type="button" class="btn btn-light border" data-bs-dismiss="modal">Close</button>
          <button type="button" class="fb-btn-primary" onclick="openServiceEnquiryModal('${esc(s.title)}', 'financial_work')">Enquire Now</button>
        </div>
      `
    });
  };

  function renderHousingLoanCards(container, items) {
    container.innerHTML = items.map(s => {
      const benefits = Array.isArray(s.benefits) ? s.benefits : [];
      const subtypes = Array.isArray(s.meta_json?.subtypes) ? s.meta_json.subtypes : [];
      return `
        <div class="col-lg-6">
          <div class="card h-100 border shadow-sm p-4 srs-housing-card">
            <div class="d-flex align-items-center gap-3 mb-3">
              <div class="srs-service-icon"><i class="${esc(s.icon_class || 'fa-solid fa-house-chimney')}"></i></div>
              <div>
                <span class="badge bg-primary-subtle text-primary border mb-1">Housing Finance Support</span>
                <h4 class="fw-bold text-navy mb-0">${esc(s.title)}</h4>
              </div>
            </div>
            <p class="text-muted small mb-3">${esc(s.full_description || s.short_description)}</p>
            ${subtypes.length ? `
              <div class="d-flex flex-wrap gap-2 mb-3">
                ${subtypes.map(st => `<span class="badge bg-light text-dark border px-2 py-1">${esc(st)}</span>`).join('')}
              </div>
            ` : ''}
            <ul class="list-unstyled small text-muted mb-4 flex-grow-1">
              ${benefits.map(b => `<li class="mb-2 d-flex align-items-start gap-2"><i class="fa-solid fa-circle-check text-success mt-1"></i><span>${esc(b)}</span></li>`).join('')}
            </ul>
            <div class="d-flex flex-wrap gap-2 mt-auto pt-3 border-top">
              <button type="button" class="fb-btn-primary" onclick="openServiceEnquiryModal('${esc(s.title)}', 'housing_loan')">
                <i class="fa-solid fa-paper-plane me-1"></i> ${esc(s.cta_label || 'Enquire Now')}
              </button>
              <a href="housing-loans.html" class="btn btn-outline-dark btn-sm d-inline-flex align-items-center">
                View Housing Loan Guide
              </a>
            </div>
          </div>
        </div>
      `;
    }).join('');
  }

  function renderLendingPartners(container, partners) {
    container.innerHTML = partners.map(p => `
      <div class="col">
        <div class="srs-partner-card h-100" title="${esc(p.name)} — ${esc(p.relationship_label)}">
          <img src="${esc(resolveAssetUrl(p.logo_url))}" alt="${esc(p.name)} logo" class="srs-partner-logo" loading="lazy">
          <div class="srs-partner-meta">
            <span class="badge bg-light text-muted border">${esc(p.category || 'Bank')}</span>
          </div>
        </div>
      </div>
    `).join('');
  }

  let allFaqsCache = [];
  let activeFaqCategory = 'ALL';

  function renderFaqSection(faqs) {
    allFaqsCache = faqs;
    const catWrap = document.getElementById('faqCategoryPills');
    const searchInput = document.getElementById('faqSearchInput');

    if (catWrap) {
      const categories = ['ALL', ...Array.from(new Set(faqs.map(f => f.category)))];
      catWrap.innerHTML = categories.map(cat => `
        <button type="button" class="btn btn-sm ${cat === 'ALL' ? 'btn-dark active' : 'btn-outline-secondary'} rounded-pill px-3"
                data-faq-cat="${esc(cat)}">
          ${cat === 'ALL' ? `All Topics (${faqs.length})` : esc(cat)}
        </button>
      `).join('');

      catWrap.querySelectorAll('button').forEach(btn => {
        btn.addEventListener('click', () => {
          activeFaqCategory = btn.getAttribute('data-faq-cat') || 'ALL';
          catWrap.querySelectorAll('button').forEach(b => {
            b.className = b === btn ? 'btn btn-sm btn-dark rounded-pill px-3 active' : 'btn btn-sm btn-outline-secondary rounded-pill px-3';
          });
          applyFaqFilters();
        });
      });
    }

    if (searchInput && !searchInput.dataset.bound) {
      searchInput.dataset.bound = '1';
      searchInput.addEventListener('input', applyFaqFilters);
    }

    applyFaqFilters();
  }

  function applyFaqFilters() {
    const acc = document.getElementById('dynamicFaqAccordion');
    if (!acc) return;
    const q = (document.getElementById('faqSearchInput')?.value || '').toLowerCase().trim();
    const limitAttr = Number(acc.getAttribute('data-faq-limit') || 0);

    let list = allFaqsCache.filter(f => {
      const matchCat = activeFaqCategory === 'ALL' || f.category === activeFaqCategory;
      const matchQ = !q || f.question.toLowerCase().includes(q) || f.answer.toLowerCase().includes(q) || f.category.toLowerCase().includes(q);
      return matchCat && matchQ;
    });

    if (limitAttr > 0 && activeFaqCategory === 'ALL' && !q) {
      list = list.slice(0, limitAttr);
    }

    const countEl = document.getElementById('faqCountBadge');
    if (countEl) countEl.textContent = `${list.length} FAQ${list.length === 1 ? '' : 's'} shown`;

    if (!list.length) {
      acc.innerHTML = '<div class="p-4 text-center text-muted bg-white">No FAQs matched your search filter.</div>';
      updateFaqJsonLd([]);
      return;
    }

    acc.innerHTML = list.map((f, idx) => {
      const cid = `dynFaqItem_${idx}`;
      const isFirst = idx === 0;
      return `
        <div class="accordion-item border-0 border-bottom">
          <h3 class="accordion-header">
            <button class="accordion-button ${isFirst ? '' : 'collapsed'} fw-bold text-navy py-3" type="button" data-bs-toggle="collapse" data-bs-target="#${cid}">
              <span class="badge bg-primary-subtle text-primary border me-2 d-none d-sm-inline">${esc(f.category)}</span>
              <span>${esc(f.question)}</span>
            </button>
          </h3>
          <div id="${cid}" class="accordion-collapse collapse ${isFirst ? 'show' : ''}" data-bs-parent="#dynamicFaqAccordion">
            <div class="accordion-body text-muted small" style="line-height:1.7;">
              ${esc(f.answer)}
            </div>
          </div>
        </div>
      `;
    }).join('');

    updateFaqJsonLd(list);
  }

  function updateFaqJsonLd(visibleFaqs) {
    let script = document.getElementById('srsFaqJsonLd');
    if (!visibleFaqs.length) {
      if (script) script.remove();
      return;
    }
    if (!script) {
      script = document.createElement('script');
      script.id = 'srsFaqJsonLd';
      script.type = 'application/ld+json';
      document.head.appendChild(script);
    }
    script.textContent = JSON.stringify({
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: visibleFaqs.map(f => ({
        '@type': 'Question',
        name: f.question,
        acceptedAnswer: {
          '@type': 'Answer',
          text: f.answer
        }
      }))
    });
  }

  /* ==========================================================================
     5. DASHBOARD / ADMIN MOBILE SIDEBAR & NAVBAR
     ========================================================================== */
  function initDashSidebar() {
    const sidebar = document.querySelector('.fb-dash-sidebar');
    if (!sidebar) return;

    const backdrop = document.createElement('div');
    backdrop.className = 'fb-dash-backdrop';
    document.body.appendChild(backdrop);

    const setOpen = (open) => sidebar.classList.toggle('show', open);
    const isMobile = () => window.matchMedia('(max-width: 991.98px)').matches;

    const topbar = document.querySelector('.fb-dash-topbar');
    if (topbar && !topbar.querySelector('.bi-list, .fa-bars')) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn-sm btn-light border d-lg-none';
      btn.setAttribute('aria-label', 'Open menu');
      btn.innerHTML = '<i class="bi bi-list fs-5"></i>';
      btn.addEventListener('click', () => setOpen(!sidebar.classList.contains('show')));

      const first = topbar.firstElementChild;
      const wrap = document.createElement('div');
      wrap.className = 'd-flex align-items-center gap-3 min-w-0';
      wrap.appendChild(btn);
      if (first) wrap.appendChild(first);
      topbar.insertBefore(wrap, topbar.firstChild);
    }

    const brand = sidebar.querySelector('.fb-dash-brand');
    if (brand && !brand.querySelector('button')) {
      const close = document.createElement('button');
      close.type = 'button';
      close.className = 'btn btn-sm text-white d-lg-none';
      close.setAttribute('aria-label', 'Close menu');
      close.innerHTML = '<i class="bi bi-x-lg"></i>';
      close.addEventListener('click', () => setOpen(false));
      brand.appendChild(close);
    }

    const sync = () => {
      const open = sidebar.classList.contains('show') && isMobile();
      backdrop.classList.toggle('show', open);
      document.body.classList.toggle('fb-no-scroll', open);
    };
    new MutationObserver(sync).observe(sidebar, { attributes: true, attributeFilter: ['class'] });

    backdrop.addEventListener('click', () => setOpen(false));
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') setOpen(false); });
    sidebar.querySelectorAll('.fb-dash-menu-link').forEach(a =>
      a.addEventListener('click', () => { if (isMobile()) setOpen(false); })
    );
    window.addEventListener('resize', () => { if (!isMobile()) setOpen(false); sync(); });
  }

  function initNavbar() {
    const navbar = document.querySelector('.fb-navbar');
    if (navbar) {
      window.addEventListener('scroll', () => {
        navbar.classList.toggle('shadow-sm', window.scrollY > 30);
      });
    }
    const currentPath = window.location.pathname.split('/').pop() || 'index.html';
    document.querySelectorAll('.fb-nav-link, .fb-dash-menu-link').forEach(link => {
      const href = link.getAttribute('href');
      if (href && (href === currentPath || (currentPath === '' && href === 'index.html'))) {
        link.classList.add('active');
      }
    });
  }

  /* ==========================================================================
     6. SUPABASE AUTH STATE UI
     ========================================================================== */
  async function initAuthUI() {
    let user = null;
    let profile = null;
    if (window.SRSSupabase && window.SRSSupabase.isConfigured()) {
      user = await window.SRSSupabase.getCurrentUser().catch(() => null);
      if (user) {
        profile = await window.SRSSupabase.getMyProfile().catch(() => null);
      }
    }

    const authContainer = document.getElementById('fb-auth-nav-container');
    const topAuthContainer = document.getElementById('fb-top-auth-container');
    const displayName = profile?.full_name || user?.user_metadata?.full_name || user?.email?.split('@')[0] || 'Account';
    const isAdmin = window.SRSSupabase ? window.SRSSupabase.isAdminUser(user, profile) : false;

    if (authContainer && user) {
      const prefix = isSubdirPage() ? '../' : '';
      authContainer.innerHTML = `
        <div class="dropdown">
          <button class="btn btn-sm btn-outline-dark dropdown-toggle d-flex align-items-center gap-2" data-bs-toggle="dropdown">
            <span class="rounded-circle bg-success text-white d-inline-flex align-items-center justify-content-center" style="width:24px;height:24px;font-size:0.75rem;">
              ${esc(displayName.charAt(0).toUpperCase())}
            </span>
            <span class="d-none d-sm-inline fw-semibold">${esc(displayName)}</span>
          </button>
          <ul class="dropdown-menu dropdown-menu-end shadow-sm border-0 py-2" style="border-radius:12px;">
            <li><h6 class="dropdown-header text-muted">${isAdmin ? 'Administrator' : 'Customer Portal'}</h6></li>
            ${isAdmin ? `<li><a class="dropdown-item fw-semibold" href="${prefix}admin/index.html"><i class="bi bi-shield-lock me-2 text-primary"></i>Admin Console</a></li>` : ''}
            <li><a class="dropdown-item" href="${prefix}dashboard/index.html"><i class="bi bi-grid-fill me-2 text-primary"></i>My Dashboard</a></li>
            <li><a class="dropdown-item" href="${prefix}dashboard/applications.html"><i class="bi bi-file-earmark-check-fill me-2 text-success"></i>My Applications</a></li>
            <li><hr class="dropdown-divider"></li>
            <li><a class="dropdown-item text-danger" href="javascript:void(0)" onclick="handleLogout()"><i class="bi bi-box-arrow-right me-2"></i>Logout</a></li>
          </ul>
        </div>
      `;
    }

    if (topAuthContainer && user) {
      const prefix = isSubdirPage() ? '../' : '';
      topAuthContainer.innerHTML = `
        <a href="${isAdmin ? prefix + 'admin/index.html' : prefix + 'dashboard/index.html'}"><i class="bi bi-person-check-fill"></i> Hi, ${esc(displayName.split(' ')[0])}</a>
        <span class="divider"></span>
        <a href="javascript:void(0)" onclick="handleLogout()"><i class="bi bi-box-arrow-right"></i> Logout</a>
      `;
    }
  }

  window.handleLogout = async function () {
    if (window.SRSSupabase && window.SRSSupabase.isConfigured()) {
      await window.SRSSupabase.signOut().catch(() => {});
    }
    showToast('Logged out successfully.', 'info');
    setTimeout(() => {
      window.location.href = isSubdirPage() ? '../index.html' : 'index.html';
    }, 450);
  };

  /* ==========================================================================
     7. DISCOVERY TABS, COMPARISON TRAY & APPLICATION MODAL (SUPABASE-BACKED)
     ========================================================================== */
  function initDiscoveryTabs() {
    const tabs = document.querySelectorAll('.fb-discovery-tab');
    const forms = {
      loan: document.getElementById('discovery-form-loan'),
      card: document.getElementById('discovery-form-card'),
      score: document.getElementById('discovery-form-score')
    };
    if (!tabs.length) return;
    tabs.forEach(tab => {
      tab.addEventListener('click', () => {
        tabs.forEach(t => t.classList.remove('active'));
        tab.classList.add('active');
        const target = tab.dataset.tab;
        Object.keys(forms).forEach(k => { if (forms[k]) forms[k].classList.add('d-none'); });
        if (forms[target]) forms[target].classList.remove('d-none');
      });
    });
  }

  window.handleHeroLoanSubmit = function (e) {
    if (e) e.preventDefault();
    const amount = parseInt(document.getElementById('heroLoanAmount')?.value || '500000', 10);
    const income = parseInt(document.getElementById('heroIncome')?.value || '75000', 10);
    const city = document.getElementById('heroCity')?.value || 'Lucknow';
    const bestRate = 10.49;
    const tenureMonths = 60;
    const r = (bestRate / 12) / 100;
    const emi = Math.round((amount * r * Math.pow(1 + r, tenureMonths)) / (Math.pow(1 + r, tenureMonths) - 1));

    showModal('quickOfferModal', {
      title: 'Indicative Loan Eligibility Summary',
      body: `
        <div class="text-center mb-4">
          <span class="badge bg-primary-subtle text-primary border px-3 py-2 rounded-pill fw-bold">
            Indicative Estimate • Subject to Lender Verification
          </span>
          <h4 class="mt-3 fw-bold text-navy">Estimated EMI: ₹ ${emi.toLocaleString('en-IN')}/mo</h4>
          <p class="text-muted small">For ₹ ${amount.toLocaleString('en-IN')} over 5 years in ${esc(city)} (Declared income ₹ ${income.toLocaleString('en-IN')}/mo)</p>
        </div>
        <div class="d-flex justify-content-center gap-2">
          <a href="bank-statement.html" class="btn btn-outline-primary btn-sm">Analyze Bank Statement First</a>
          <button class="fb-btn-primary btn-sm" onclick="openApplyModal('SRS Partner Network', 'Personal / Business Loan Enquiry', ${amount})">Submit Formal Enquiry</button>
        </div>
      `
    });
  };

  function initComparisonTray() {
    const stored = sessionStorage.getItem('srs_compared_products');
    if (stored) {
      try { comparedProducts = JSON.parse(stored); } catch (_) { comparedProducts = []; }
    }
    updateComparisonTrayUI();
  }

  window.toggleCompare = function (id, name, type, lender, rate, fee) {
    const index = comparedProducts.findIndex(p => p.id === id);
    if (index > -1) {
      comparedProducts.splice(index, 1);
      showToast(`Removed ${name || 'product'} from comparison`, 'info');
    } else {
      if (comparedProducts.length >= 4) {
        showToast('You can compare a maximum of 4 products at once.', 'error');
        return;
      }
      comparedProducts.push({ id, name, type, lender, rate, fee });
      showToast(`Added ${name} to comparison.`, 'success');
    }
    sessionStorage.setItem('srs_compared_products', JSON.stringify(comparedProducts));
    updateComparisonTrayUI();
  };

  function updateComparisonTrayUI() {
    let tray = document.getElementById('fb-comparison-tray');
    if (!tray) {
      tray = document.createElement('div');
      tray.id = 'fb-comparison-tray';
      tray.className = 'fb-comparison-tray';
      document.body.appendChild(tray);
    }
    const dock = document.getElementById('srsFloatingContacts');
    if (comparedProducts.length === 0) {
      tray.classList.remove('show');
      if (dock) dock.classList.remove('tray-offset');
      return;
    }
    tray.classList.add('show');
    if (dock) dock.classList.add('tray-offset');
    tray.innerHTML = `
      <div class="container d-flex align-items-center justify-content-between flex-wrap gap-3">
        <div class="d-flex align-items-center gap-2">
          <span class="badge bg-success rounded-pill px-3 py-2 fw-bold">${comparedProducts.length} Selected</span>
          <span class="fw-bold text-navy small d-none d-sm-inline">Compare Products</span>
        </div>
        <div class="d-flex align-items-center gap-2 flex-wrap">
          ${comparedProducts.map(p => `
            <span class="badge bg-light text-dark border px-2 py-2 d-flex align-items-center gap-1">
              <span class="text-truncate" style="max-width:110px;">${esc(p.name)}</span>
              <i class="bi bi-x-circle-fill text-muted ms-1 cursor-pointer" onclick="toggleCompare('${esc(p.id)}','','','','','')"></i>
            </span>
          `).join('')}
        </div>
        <div class="d-flex gap-2">
          <button class="btn btn-sm btn-outline-danger" onclick="clearComparison()">Clear</button>
          <button class="btn btn-sm fb-btn-primary" onclick="openComparisonModal()">Compare Now</button>
        </div>
      </div>
    `;
  }

  window.clearComparison = function () {
    comparedProducts = [];
    sessionStorage.removeItem('srs_compared_products');
    updateComparisonTrayUI();
  };

  window.openComparisonModal = function () {
    if (comparedProducts.length < 2) {
      showToast('Select at least 2 products to compare.', 'info');
      return;
    }
    let th = '<th>Feature</th>', r1 = '<td>Lender / Institution</td>', r2 = '<td>Category</td>', r3 = '<td>Indicative Terms</td>', r4 = '<td>Action</td>';
    comparedProducts.forEach(p => {
      th += `<th class="text-center">${esc(p.name)}</th>`;
      r1 += `<td class="text-center fw-semibold text-primary">${esc(p.lender)}</td>`;
      r2 += `<td class="text-center"><span class="badge bg-light text-dark border">${esc(p.type)}</span></td>`;
      r3 += `<td class="text-center fw-bold text-success">${esc(p.rate)}</td>`;
      r4 += `<td class="text-center"><button class="btn btn-sm fb-btn-primary" onclick="openApplyModal('${esc(p.lender)}', '${esc(p.name)}', 500000)">Enquire</button></td>`;
    });
    showModal('comparisonModal', {
      title: 'Side-by-Side Product Comparison',
      body: `<div class="table-responsive"><table class="table table-bordered align-middle"><thead class="table-light"><tr>${th}</tr></thead><tbody><tr>${r1}</tr><tr>${r2}</tr><tr>${r3}</tr><tr>${r4}</tr></tbody></table></div>`
    });
  };

  function initGlobalModals() {
    if (!document.getElementById('fb-global-modal-wrap')) {
      const wrap = document.createElement('div');
      wrap.id = 'fb-global-modal-wrap';
      wrap.innerHTML = `
        <div class="modal fade" id="fbDynamicModal" tabindex="-1" aria-hidden="true">
          <div class="modal-dialog modal-dialog-centered modal-lg">
            <div class="modal-content" style="border-radius:16px; overflow:hidden;">
              <div class="modal-header border-bottom px-4 py-3 bg-light">
                <h5 class="modal-title fw-bold text-navy" id="fbDynamicModalTitle">SRS Financial Solutions</h5>
                <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button>
              </div>
              <div class="modal-body p-4" id="fbDynamicModalBody"></div>
            </div>
          </div>
        </div>
      `;
      document.body.appendChild(wrap);
    }
  }

  window.showModal = function (id, options) {
    initGlobalModals();
    const modalEl = document.getElementById('fbDynamicModal');
    if (!modalEl) return;
    document.getElementById('fbDynamicModalTitle').innerHTML = options.title || 'Notification';
    document.getElementById('fbDynamicModalBody').innerHTML = options.body || '';
    bootstrap.Modal.getOrCreateInstance(modalEl).show();
  };

  window.openApplyModal = function (lender, product, amount = 500000) {
    showModal('applyModal', {
      title: `<i class="bi bi-file-earmark-plus text-success me-2"></i>Loan Enquiry: ${esc(product)}`,
      body: `
        <form id="instantApplyForm" onsubmit="handleApplySubmit(event, '${esc(lender)}', '${esc(product)}')">
          <div class="alert alert-light border small mb-3">
            <i class="bi bi-info-circle-fill text-primary me-1"></i> Submitted securely to SRS Financial Solutions • Subject to bank eligibility & documentation.
          </div>
          <div class="row g-3">
            <div class="col-md-6">
              <label class="fb-form-label">Full Name</label>
              <input type="text" class="fb-form-control" id="appFullName" placeholder="Full Name" required minlength="2">
            </div>
            <div class="col-md-6">
              <label class="fb-form-label">Mobile Number</label>
              <input type="tel" class="fb-form-control" id="appPhone" placeholder="+91 98XXXXXXXX" required>
            </div>
            <div class="col-md-6">
              <label class="fb-form-label">Email Address</label>
              <input type="email" class="fb-form-control" id="appEmail" placeholder="name@example.com" required>
            </div>
            <div class="col-md-6">
              <label class="fb-form-label">Requested Loan Amount (₹)</label>
              <input type="number" class="fb-form-control" id="appAmount" value="${Number(amount) || 500000}" min="10000" required>
            </div>
            <div class="col-md-6">
              <label class="fb-form-label">Employment / Business Type</label>
              <select class="fb-form-select" id="appEmp">
                <option selected>Salaried</option>
                <option>Business Owner / MSME</option>
                <option>Self-Employed Professional</option>
              </select>
            </div>
            <div class="col-md-6">
              <label class="fb-form-label">City</label>
              <input type="text" class="fb-form-control" id="appCity" placeholder="Lucknow" required>
            </div>
          </div>
          <div class="form-check mt-3">
            <input class="form-check-input" type="checkbox" id="appConsent" checked required>
            <label class="form-check-label small text-muted" for="appConsent">
              I authorize SRS Financial Solutions to contact me regarding this loan enquiry.
            </label>
          </div>
          <div id="appSubmitError" class="alert alert-danger d-none py-2 small mt-3"></div>
          <div class="mt-4 d-flex justify-content-end gap-2">
            <button type="button" class="btn btn-light border" data-bs-dismiss="modal">Cancel</button>
            <button type="submit" class="fb-btn-primary" id="appSubmitBtn">Submit Enquiry</button>
          </div>
        </form>
      `
    });
  };

  window.handleApplySubmit = async function (e, lender, product) {
    e.preventDefault();
    const btn = document.getElementById('appSubmitBtn');
    const errEl = document.getElementById('appSubmitError');
    if (btn) { btn.disabled = true; btn.textContent = 'Submitting...'; }
    if (errEl) errEl.classList.add('d-none');

    try {
      const name = document.getElementById('appFullName').value;
      const phone = document.getElementById('appPhone').value;
      const email = document.getElementById('appEmail').value;
      const amount = document.getElementById('appAmount').value;
      const emp = document.getElementById('appEmp').value;
      const city = document.getElementById('appCity').value;

      await window.SRSSupabase.submitLoanApplication({
        applicant_name: name,
        phone,
        email,
        lender,
        product,
        amount,
        employment_type: emp,
        city
      });

      const modalEl = document.getElementById('fbDynamicModal');
      bootstrap.Modal.getInstance(modalEl)?.hide();
      showToast('Your loan enquiry has been recorded in our system!', 'success');
    } catch (err) {
      if (errEl) {
        errEl.textContent = err?.message || 'Submission failed. Please verify your details.';
        errEl.classList.remove('d-none');
      }
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = 'Submit Enquiry'; }
    }
  };

  /* ==========================================================================
     8. GLOBAL SEARCH MODAL (NO INVESTMENT / SIP / GST LINKS)
     ========================================================================== */
  function initSearch() {
    const searchBtn = document.getElementById('fb-nav-search-btn');
    if (!searchBtn) return;
    const prefix = isSubdirPage() ? '../' : '';
    searchBtn.addEventListener('click', () => {
      showModal('searchModal', {
        title: `<i class="bi bi-search me-2"></i>Search ${esc(activeSettings.website_name)}`,
        body: `
          <div class="input-group mb-3">
            <span class="input-group-text bg-white border-end-0"><i class="bi bi-search text-muted"></i></span>
            <input type="text" class="form-control border-start-0 ps-0" id="globalSearchInput" placeholder="Search statement analyzer, housing loans, LAP, FAQs..." autofocus onkeyup="filterSearchResults(this.value)">
          </div>
          <div id="searchResultsList" class="list-group list-group-flush small">
            <a href="${prefix}bank-statement.html" class="list-group-item list-group-item-action d-flex justify-content-between align-items-center py-2">
              <span><i class="fa-solid fa-file-invoice-dollar text-success me-2"></i>Bank Statement Analyzer (PDF, OCR, Excel, CSV)</span>
              <span class="badge bg-light text-muted">Analyzer</span>
            </a>
            <a href="${prefix}housing-loans.html" class="list-group-item list-group-item-action d-flex justify-content-between align-items-center py-2">
              <span><i class="fa-solid fa-house-chimney text-primary me-2"></i>Housing Loans & Loan Against Property (LAP)</span>
              <span class="badge bg-light text-muted">Housing</span>
            </a>
            <a href="${prefix}business-loans.html" class="list-group-item list-group-item-action d-flex justify-content-between align-items-center py-2">
              <span><i class="fa-solid fa-briefcase text-primary me-2"></i>Business Loans, Working Capital & OD Limits</span>
              <span class="badge bg-light text-muted">Business</span>
            </a>
            <a href="${prefix}personal-loans.html" class="list-group-item list-group-item-action d-flex justify-content-between align-items-center py-2">
              <span><i class="fa-solid fa-wallet text-success me-2"></i>Personal Loans</span>
              <span class="badge bg-light text-muted">Loans</span>
            </a>
            <a href="${prefix}emi-calculator.html" class="list-group-item list-group-item-action d-flex justify-content-between align-items-center py-2">
              <span><i class="fa-solid fa-calculator text-primary me-2"></i>Loan EMI & Eligibility Calculators</span>
              <span class="badge bg-light text-muted">Tools</span>
            </a>
            <a href="${prefix}faq.html" class="list-group-item list-group-item-action d-flex justify-content-between align-items-center py-2">
              <span><i class="fa-solid fa-circle-question text-info me-2"></i>Frequently Asked Questions (25+ Guides)</span>
              <span class="badge bg-light text-muted">FAQs</span>
            </a>
            <a href="${prefix}contact.html" class="list-group-item list-group-item-action d-flex justify-content-between align-items-center py-2">
              <span><i class="fa-solid fa-headset text-success me-2"></i>Contact Support & Enquiry Desk</span>
              <span class="badge bg-light text-muted">Support</span>
            </a>
          </div>
        `
      });
    });
  }

  window.filterSearchResults = function (query) {
    const items = document.querySelectorAll('#searchResultsList a');
    const q = query.toLowerCase().trim();
    items.forEach(el => {
      el.style.display = el.textContent.toLowerCase().includes(q) ? 'flex' : 'none';
    });
  };

  /* ==========================================================================
     9. TOAST NOTIFICATION ENGINE
     ========================================================================== */
  window.showToast = function (message, type = 'info') {
    let container = document.querySelector('.fb-toast-container');
    if (!container) {
      container = document.createElement('div');
      container.className = 'fb-toast-container';
      document.body.appendChild(container);
    }
    const icons = {
      success: 'bi-check-circle-fill text-success',
      error: 'bi-exclamation-triangle-fill text-danger',
      info: 'bi-info-circle-fill text-primary'
    };
    const toast = document.createElement('div');
    toast.className = `fb-toast ${type}`;
    toast.innerHTML = `
      <i class="bi ${icons[type] || icons.info} fs-5"></i>
      <div class="flex-grow-1"><div class="small fw-semibold text-navy">${esc(message)}</div></div>
      <button type="button" class="btn-close btn-close-sm" onclick="this.parentElement.remove()" aria-label="Dismiss"></button>
    `;
    container.appendChild(toast);
    setTimeout(() => {
      if (toast.parentElement) {
        toast.style.opacity = '0';
        toast.style.transform = 'translateY(10px)';
        toast.style.transition = 'all 0.3s ease';
        setTimeout(() => toast.remove(), 300);
      }
    }, 4200);
  };
})();
