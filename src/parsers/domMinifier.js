/**
 * Token-Optimized DOM Minifier
 * Strips 99% of raw HTML (scripts, svgs, styles, navs, footers) and extracts
 * ONLY interactive form elements, labels, options, and validations.
 * Reduces token consumption from 50,000+ tokens to < 500 tokens!
 */

class DomMinifier {
  /**
   * Script to be executed inside browser page context via Playwright page.evaluate()
   */
  static getExtractionScript() {
    return () => {
      const fields = [];
      const buttons = [];

      // Helper to find label text for any element
      function findLabel(el) {
        if (!el) return '';
        // 1. Direct aria-label or placeholder
        if (el.getAttribute('aria-label')) return el.getAttribute('aria-label').trim();
        const namedBy = (el.getAttribute('aria-labelledby') || '').split(/\s+/).map(id => document.getElementById(id)?.textContent?.trim()).filter(Boolean);
        if (namedBy.length) return namedBy.join(' ');

        // 2. Label with 'for' attribute matching id
        if (el.id) {
          const labelEl = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
          if (labelEl && labelEl.innerText.trim()) return labelEl.innerText.trim();
        }

        // 3. Closest wrapping label or form-group container
        const parentLabel = el.closest('label');
        if (parentLabel && parentLabel.innerText.trim()) {
          return parentLabel.innerText.replace(el.innerText || '', '').trim();
        }

        // 4. Closest field container label
        const container = el.closest('.form-group, .field, [class*="form-item"], [class*="Field"], [class*="form-group"], [class*="form-field"], mat-form-field, [data-automation-id]');
        if (container) {
          const labelInside = container.querySelector('label, [class*="label"], [class*="Label"], mat-label, .mat-form-field-label');
          if (labelInside && labelInside.innerText.trim()) return labelInside.innerText.trim();
        }

        // 5. Preceding sibling label or text
        let prev = el.previousElementSibling;
        while (prev) {
          if (prev.tagName.toLowerCase() === 'label' || prev.tagName.toLowerCase() === 'mat-label' || prev.getAttribute('class')?.includes('label')) {
            return prev.innerText.trim();
          }
          prev = prev.previousElementSibling;
        }

        // 6. Parent's previous sibling
        if (el.parentElement && el.parentElement.previousElementSibling) {
          const pPrev = el.parentElement.previousElementSibling;
          if (pPrev.tagName.toLowerCase() === 'label' || pPrev.getAttribute('class')?.includes('label') || (pPrev.innerText && pPrev.innerText.length < 60)) {
            const txt = pPrev.innerText.trim();
            if (txt) return txt;
          }
        }

        return el.name || el.placeholder || el.id || '';
      }

      // Helper to clean label text (remove asterisks, required indicators, trim)
      function cleanText(txt) {
        return (txt || '').replace(/\s+/g, ' ').replace(/\*$/, '').trim();
      }

      // Helper to generate a unique, resilient CSS selector
      function getUniqueSelector(el) {
        if (el.id && document.querySelectorAll('#' + CSS.escape(el.id)).length === 1) return '#' + CSS.escape(el.id);
        const path = [];
        for (let cur = el; cur && cur !== document.body; cur = cur.parentElement) {
          const index = Array.from(cur.parentElement.children).indexOf(cur) + 1;
          path.unshift(cur.tagName.toLowerCase() + ':nth-child(' + index + ')');
        }
        return 'body > ' + path.join(' > ');
      }

      // Helper to check if an element is genuinely visible and part of the active form step
      function isElementVisible(el) {
        if (!el) return false;

        // Filter out inactive steps in Angular Material, Workday, or multi-step wizards
        const hiddenStepContainer = el.closest(
          '.mat-horizontal-stepper-content[aria-hidden="true"], ' +
          '.mat-step-body:not(.mat-step-body-active), ' +
          '[role="tabpanel"][aria-hidden="true"], ' +
          '.tab-pane:not(.active), .step[hidden], .wizard-step[hidden]'
        );
        if (hiddenStepContainer) return false;

        if (el.parentElement?.closest('[hidden], [aria-hidden="true"]')) return false;
        if (el.type !== 'file' && (el.getAttribute('aria-hidden') === 'true' || el.hidden)) return false;
        if (el.type === 'file') return true; // File inputs in active step may have opacity:0 or custom styling

        if (el.offsetParent === null) {
          const style = window.getComputedStyle(el);
          if (style.position !== 'fixed' && style.position !== 'sticky') return false;
        }

        const style = window.getComputedStyle(el);
        if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;

        const rect = el.getBoundingClientRect();
        if (rect.width === 0 && rect.height === 0) return false;

        return true;
      }

      // 1. Process all standard inputs and textareas
      const inputElements = Array.from(document.querySelectorAll('input:not([type="hidden"]), textarea, select'));

      inputElements.forEach((el, idx) => {
        // Skip invisible elements or elements in inactive steps
        if (!isElementVisible(el) || el.disabled || el.readOnly) return;

        // Skip facet search filters (checkboxes in filter sidebars, category filters, etc.)
        const isFilterElement = Boolean(
          el.closest('.filter-section, #filters, .filters, .facet-search, .search-filters, [class*="filter" i], [class*="facet" i], [class*="refine" i], [class*="search-bar" i], [class*="search-filter" i], [class*="rad-filter" i], aside, [role="search"], [aria-label*="filter" i], [data-qa*="filter" i], [id*="filter" i]')
        );
        if (isFilterElement) return;

        // Skip Cookie Consent / OneTrust / Privacy modal elements (e.g. #vendor-search-handler)
        const isCookieElement = Boolean(
          el.id.includes('vendor-search') ||
          el.id.includes('onetrust') ||
          el.id.includes('ot-group') ||
          (el.getAttribute('aria-label') || '').toLowerCase().includes('cookie') ||
          el.closest('#onetrust-banner-sdk, #onetrust-consent-sdk, .onetrust-pc-dark, [class*="cookie" i], [id*="cookie" i]')
        );
        if (isCookieElement) return;

        // Skip honeypot anti-bot fields (e.g. Workday beecatcher)
        if (el.getAttribute('data-automation-id') === 'beecatcher' || (el.getAttribute('aria-label') || '').includes('for robots only')) {
          return;
        }

        const type = (el.type || el.tagName.toLowerCase()).toLowerCase();
        const rawLabel = findLabel(el);
        const label = cleanText(rawLabel);

        // Skip if label contains job/opening counts (e.g., "Cloud 189 jobs", "0-2 years 4646 jobs", "Engineering (12)")
        if (
          /\b\d+\s+jobs?\b/i.test(label) ||
          /\b\d+\s+openings?\b/i.test(label) ||
          /\b\d+\s+positions?\b/i.test(label) ||
          /\b\d+\s+roles?\b/i.test(label) ||
          /\(\s*\d+\s*\)/.test(label)
        ) {
          return;
        }

        // Skip search keyword / location inputs on job boards
        const isSearchInput = (
          type === 'search' ||
          /^(search|keyword|query|radius)$/i.test(el.name || '') ||
          /^(search|keyword|query)$/i.test(el.id || '') ||
          /search\s*(locations?|jobs?|roles?|by)?|find\s*jobs?|keywords?/i.test(label) ||
          /search\s*(locations?|jobs?|roles?|by)?|find\s*jobs?|keywords?/i.test(el.placeholder || '')
        );
        if (isSearchInput) return;

        const isRequired = el.required || el.getAttribute('aria-required') === 'true' || rawLabel.includes('*');

        // Extract options if it's a select element
        let options = [];
        if (el.tagName.toLowerCase() === 'select') {
          options = Array.from(el.options)
            .map(opt => ({ text: opt.text.trim(), value: opt.value }))
            .filter(opt => opt.text && opt.value !== '');
        }

        fields.push({
          index: fields.length,
          tag: el.tagName.toLowerCase(),
          type,
          id: el.id || '',
          name: el.name || '',
          label,
          placeholder: el.placeholder || '',
          required: isRequired,
          sectionLabel: el.closest('fieldset, [role="group"], section[aria-label]')?.querySelector('legend')?.textContent || el.closest('[role="group"],section[aria-label]')?.getAttribute('aria-label') || '',
          optionLabel: label,
          groupLabel: el.closest('fieldset')?.querySelector('legend')?.innerText || el.closest('[role="radiogroup"]')?.getAttribute('aria-label') || '',
          currentValue: type === 'radio' || type === 'checkbox' ? (el.checked ? 'checked' : '') : el.value || '',
          optionValue: el.value || '',
          invalid: el.matches('[aria-invalid="true"]') || (el.willValidate && !el.validity.valid),
          options,
          selector: getUniqueSelector(el)
        });
      });

      // 2. Process Custom React/Workday/Vue/Angular Combobox Dropdowns
      const customDropdowns = Array.from(document.querySelectorAll(
        '[role="combobox"], [role="listbox"], [aria-haspopup="listbox"], [aria-haspopup="true"], [data-automation-id*="dropdown"], ' +
        '.select2-container, mat-select, .mat-select, .ng-select, .p-dropdown, [class*="select-container"], ' +
        '[class*="custom-select"], [class*="form-select"], [class*="dropdown-toggle"], button.dropdown-toggle, [data-toggle="dropdown"], ' +
        'mat-form-field select, mat-form-field mat-select, [formcontrolname*="nation" i], [formcontrolname*="country" i]'
      ));
      customDropdowns.forEach((el, idx) => {
        // Skip invisible dropdowns or dropdowns in inactive steps
        if (!isElementVisible(el) || el.matches('select, input, textarea')) return;

        // Skip facet filters
        if (el.closest('.filter-section, #filters, .filters, .facet-search, .search-filters, [class*="filter" i], [class*="facet" i], [class*="refine" i], [class*="search-bar" i], [class*="search-filter" i], [class*="rad-filter" i], aside, [role="search"], [aria-label*="filter" i], [data-qa*="filter" i]')) return;

        const rawLabel = findLabel(el);
        const label = cleanText(rawLabel);

        if (
          /\b\d+\s+jobs?\b/i.test(label) ||
          /\b\d+\s+openings?\b/i.test(label) ||
          /\(\s*\d+\s*\)/.test(label)
        ) {
          return;
        }

        fields.push({
          index: fields.length,
          tag: 'custom-select',
          type: 'custom-select',
          id: el.id || '',
          name: el.getAttribute('data-automation-id') || '',
          label: label || 'Custom Dropdown',
          placeholder: el.getAttribute('placeholder') || '',
          required: el.getAttribute('aria-required') === 'true' || rawLabel.includes('*'),
          currentValue: /^(select|choose|please select|search)(?:\s|$)/i.test(el.innerText.trim()) ? '' : (el.value || el.innerText.trim()),
          options: [],
          selector: getUniqueSelector(el)
        });
      });

      // 3. Process Navigation & Action Buttons (Submit, Next, Review, Apply)
      const actionElements = Array.from(document.querySelectorAll('button, input[type="submit"], a[role="button"], a.btn, a[class*="apply"], [data-automation-id*="bottom-navigation-next-button"]'));
      actionElements.forEach((el) => {
        // Skip invisible buttons
        const style = window.getComputedStyle(el);
        if (style.display === 'none' || style.visibility === 'hidden' || el.offsetParent === null) return;
        if (el.getAttribute('aria-hidden') === 'true') return;

        // Check disabled status (we keep disabled buttons so orchestrator can poll them)
        const isButtonDisabled = Boolean(el.disabled || el.getAttribute('aria-disabled') === 'true' || el.classList.contains('disabled') || el.classList.contains('mat-button-disabled'));

        // Skip search filter buttons (e.g. #filter-apply-handler)
        const isFilterBtn = Boolean(
          el.id.toLowerCase().includes('filter') ||
          (el.className && typeof el.className === 'string' && el.className.toLowerCase().includes('filter')) ||
          el.closest('.filter-section, #filters, .filters, .facet-search, .search-filters, [class*="filter" i], [class*="facet" i], [class*="refine" i], [class*="search-bar" i], [class*="search-filter" i], [class*="rad-filter" i], aside, [role="search"], [id*="filter"]')
        );
        if (isFilterBtn) return;

        // Skip search directory pagination controls (e.g. <a class="pagination__next">Next</a>)
        const isPagination = Boolean(
          el.closest('.pagination, [class*="pagination" i], .pager, [class*="pager" i], [aria-label*="pagination" i], [aria-label*="page" i], nav[role="navigation"]') ||
          (el.className && typeof el.className === 'string' && el.className.toLowerCase().includes('pagination')) ||
          (el.getAttribute('aria-label') || '').toLowerCase().includes('page') ||
          (el.getAttribute('href') || '').includes('page=') ||
          (el.getAttribute('href') || '').includes('pageNum=')
        );
        if (isPagination) return;

        const text = (el.innerText || el.value || '').trim().toLowerCase();
        const ariaLabel = (el.getAttribute('aria-label') || '').toLowerCase();
        const fullDesc = (text + ' ' + ariaLabel + ' ' + (el.className || '') + ' ' + (el.id || '')).toLowerCase();

        // STRICT EXCLUSION: Carousels, sliders, slideshows, pagination arrows, media banners
        const isCarouselOrMedia =
          fullDesc.includes('slide') ||
          fullDesc.includes('carousel') ||
          fullDesc.includes('swiper') ||
          fullDesc.includes('slick') ||
          fullDesc.includes('splide') ||
          fullDesc.includes('banner') ||
          fullDesc.includes('autorotate') ||
          fullDesc.includes('gallery') ||
          el.getAttribute('aria-roledescription') === 'slide' ||
          Boolean(el.closest('[class*="carousel"], [class*="slider"], [class*="swiper"], [class*="splide"], [class*="slick"], [role="region"][aria-roledescription="carousel"]'));
        if (isCarouselOrMedia) return;

        if (!text && !ariaLabel) return;
        const checkText = text || ariaLabel;

        // Skip search actions
        if (
          checkText === 'search' ||
          checkText === 'search jobs' ||
          checkText === 'find jobs' ||
          checkText === 'filter' ||
          checkText === 'apply filters' ||
          checkText === 'refine' ||
          checkText === 'clear' ||
          checkText === 'clear all' ||
          checkText === 'reset filters'
        ) {
          return;
        }
        const autoId = (el.getAttribute('data-automation-id') || '').toLowerCase();

        let actionType = 'other';
        // Classify Submit vs Apply vs Next vs Review
        if (checkText.includes('submit application') || checkText === 'submit' || checkText.includes('send application') || checkText.includes('finish') || checkText.includes('confirm application')) {
          actionType = 'submit';
        } else if (checkText.includes('apply for this job') || checkText.includes('apply now') || checkText === 'apply' || checkText.includes('apply manually') || checkText.includes('easy apply') || checkText.includes('apply with') || checkText.includes('apply online') || checkText === 'quick apply' || autoId.includes('apply')) {
          actionType = 'apply';
        } else if (
          checkText === 'next' ||
          checkText === 'next step' ||
          checkText === 'next page' ||
          checkText === 'continue' ||
          checkText === 'save and continue' ||
          checkText === 'save & continue' ||
          checkText === 'proceed' ||
          checkText === 'next >' ||
          checkText === 'next »' ||
          checkText === 'next →' ||
          autoId.includes('next') ||
          autoId.includes('continue') ||
          autoId.includes('bottom-navigation-next')
        ) {
          actionType = 'next';
        } else if (checkText.includes('review') || checkText.includes('verify')) {
          actionType = 'review';
        }

        if (actionType !== 'other') {
          buttons.push({
            actionType,
            text: el.innerText || el.value || el.getAttribute('aria-label') || actionType,
            disabled: isButtonDisabled,
            selector: getUniqueSelector(el)
          });
        }
      });

      // Detect if page has validation errors
      const errorElements = Array.from(document.querySelectorAll('.error, [class*="error-message"], [role="alert"], [data-automation-id*="error"]'));
      const errors = errorElements.filter(el => el.getClientRects().length).map(e => e.innerText.trim()).filter(Boolean);

      return {
        url: window.location.href,
        title: document.title,
        fields,
        buttons,
        errors,
        pageTextSnippet: document.body ? (document.body.innerText || '').substring(0, 1500) : ''
      };
    };
  }

  /**
   * Produce a compact summary for the LLM (only ~300-500 tokens)
   */
  static formatForPrompt(minifiedForm) {
    const simplifiedFields = minifiedForm.fields.map(f => {
      let desc = `[#${f.index}] ${f.label || f.name || 'Field'} (${f.type}${f.required ? ', REQUIRED' : ''})`;
      if (f.options && f.options.length > 0) {
        desc += ` Options: [${f.options.slice(0, 15).map(o => `"${o.text}"`).join(', ')}${f.options.length > 15 ? ', ...' : ''}]`;
      }
      return desc;
    });

    return {
      title: minifiedForm.title,
      fieldCount: minifiedForm.fields.length,
      fieldList: simplifiedFields.join('\n'),
      buttons: minifiedForm.buttons.map(b => `${b.actionType.toUpperCase()}: "${b.text}"`).join(' | ')
    };
  }
}

module.exports = { DomMinifier };
