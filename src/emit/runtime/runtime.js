/**
 * lovable-to-wp runtime: restores the interactions React used to provide.
 * - shadcn/Radix checkboxes and accordions
 * - native forms submit to WordPress (stored as leads, emailed, sent to a webhook)
 */
(function () {
  "use strict";
  var cfg = window.l2wpRuntime || {};

  // Radix checkbox: <button role="checkbox" aria-checked data-state> + hidden <input type="checkbox">.
  document.addEventListener("click", function (e) {
    var box = e.target.closest && e.target.closest('button[role="checkbox"]');
    if (!box) return;
    e.preventDefault();
    var on = box.getAttribute("aria-checked") !== "true";
    box.setAttribute("aria-checked", on ? "true" : "false");
    box.setAttribute("data-state", on ? "checked" : "unchecked");
    var input = box.nextElementSibling;
    if (input && input.type === "checkbox") input.checked = on;
    if (!box.querySelector("svg") && on) {
      box.innerHTML = '<span data-state="checked" class="flex items-center justify-center text-current" style="pointer-events:none"><svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="h-4 w-4"><path d="M20 6 9 17l-5-5"></path></svg></span>';
    } else if (!on) {
      box.innerHTML = "";
    }
  });

  // Any remaining Radix disclosure (accordion/collapsible kept as HTML): toggle its controlled region.
  document.addEventListener("click", function (e) {
    var t = e.target.closest && e.target.closest("button[aria-controls][aria-expanded]");
    if (!t || t.getAttribute("role") === "checkbox" || t.getAttribute("aria-haspopup")) return;
    var region = document.getElementById(t.getAttribute("aria-controls"));
    if (!region) return;
    var open = t.getAttribute("aria-expanded") !== "true";
    t.setAttribute("aria-expanded", open ? "true" : "false");
    t.setAttribute("data-state", open ? "open" : "closed");
    region.setAttribute("data-state", open ? "open" : "closed");
    region.hidden = !open;
  });

  function utm() {
    var out = {};
    try {
      var q = new URLSearchParams(location.search);
      ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "gclid", "fbclid"].forEach(function (k) {
        var v = q.get(k) || sessionStorage.getItem("l2wp_" + k);
        if (v) {
          out[k] = v;
          sessionStorage.setItem("l2wp_" + k, v);
        }
      });
    } catch (err) {}
    return out;
  }
  utm(); // remember attribution from the landing page for later submissions

  function fieldKey(el) {
    if (el.name) return el.name;
    if (el.id) return el.id;
    return el.getAttribute("aria-label") || el.getAttribute("placeholder") || "";
  }

  document.addEventListener("submit", function (e) {
    var form = e.target;
    if (!(form instanceof HTMLFormElement) || form.hasAttribute("data-l2wp-skip")) return;
    if (!cfg.endpoint) return;
    e.preventDefault();
    if (form.dataset.l2wpBusy) return;

    var fields = {};
    var missing = [];
    form.querySelectorAll("input, select, textarea").forEach(function (el) {
      if (el.type === "submit" || el.type === "button" || el.getAttribute("aria-hidden") === "true") return;
      var key = fieldKey(el);
      if (!key) return;
      if (el.type === "checkbox" || el.type === "radio") {
        if (el.checked) fields[key] = el.value || "on";
      } else {
        fields[key] = el.value;
      }
      if (el.required && !el.value) missing.push(el);
    });
    form.querySelectorAll('button[role="checkbox"]').forEach(function (b) {
      fields[b.id || b.getAttribute("name") || "consent"] = b.getAttribute("aria-checked") === "true" ? "yes" : "no";
    });
    if (missing.length) {
      missing[0].focus();
      missing[0].setAttribute("aria-invalid", "true");
      return;
    }

    var submit = form.querySelector('[type="submit"]');
    form.dataset.l2wpBusy = "1";
    if (submit) submit.disabled = true;

    fetch(cfg.endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        form: form.getAttribute("aria-label") || form.getAttribute("data-event") || form.id || "form",
        page: location.pathname,
        fields: fields,
        attribution: utm(),
        hp: (form.querySelector('input[name="l2wp_hp"]') || {}).value || "",
        started: Number(form.dataset.l2wpStarted || 0)
      })
    })
      .then(function (r) {
        if (!r.ok) throw new Error("HTTP " + r.status);
        return r.json();
      })
      .then(function () {
        (window.dataLayer = window.dataLayer || []).push({ event: form.getAttribute("data-event") || "l2wp_form_submit", form: form.getAttribute("aria-label") || "" });
        if (cfg.thankYou) {
          location.href = cfg.thankYou;
          return;
        }
        var done = document.createElement("div");
        done.className = "rounded-lg border border-border bg-secondary p-6 text-center";
        done.setAttribute("role", "status");
        done.textContent = cfg.successMessage || "Thank you. We'll be in touch shortly.";
        form.replaceWith(done);
      })
      .catch(function () {
        delete form.dataset.l2wpBusy;
        if (submit) submit.disabled = false;
        alert(cfg.errorMessage || "Something went wrong. Please try again.");
      });
  });

  // Honeypot and start time, added to every form for spam filtering.
  document.querySelectorAll("form").forEach(function (form) {
    form.dataset.l2wpStarted = String(Date.now());
    var hp = document.createElement("input");
    hp.type = "text";
    hp.name = "l2wp_hp";
    hp.tabIndex = -1;
    hp.autocomplete = "off";
    hp.setAttribute("aria-hidden", "true");
    hp.style.cssText = "position:absolute;left:-9999px;width:1px;height:1px;opacity:0";
    form.appendChild(hp);
  });
})();
