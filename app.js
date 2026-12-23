(function () {
  "use strict";

  const data = window.LEAP_DATA;
  if (!data) {
    document.body.innerHTML = '<main style="padding:40px;font-family:sans-serif"><h1>Evidence data unavailable</h1><p>The LEAP dataset could not be loaded.</p></main>';
    return;
  }

  const byId = new Map(data.links.map((link) => [String(link.id), link]));
  const state = {
    scenario: "BUI09",
    layer: "priority",
    aggregation: "max",
    threshold: 100,
    plan: "Ponds",
    selectedId: byId.has("336") ? "336" : String(data.links[0].id),
    view: "evidence"
  };

  const floodColors = { Dry: "#aeb9c2", DN1: "#8fd3d1", DN2: "#4bb9c1", DN3: "#2d69b3", DN4: "#7a2143" };
  const walkColors = { Q1: "#cbd3dc", Q2: "#90acd0", Q3: "#5f88c4", Q4: "#234e85" };
  const labels = {
    max: "maximum",
    p95: "95th percentile"
  };

  const $ = (selector) => document.querySelector(selector);
  const $$ = (selector) => [...document.querySelectorAll(selector)];
  const fmt = (value, digits = 3) => Number(value || 0).toFixed(digits);
  const humanize = (value) => String(value || "Not recorded").replace(/([a-z])([A-Z])/g, "$1 $2").replaceAll("_", " ");

  function classifyFlood(value) {
    const depth = Number(value || 0);
    if (depth < 0.05) return "Dry";
    if (depth < 0.15) return "DN1";
    if (depth < 0.20) return "DN2";
    if (depth <= data.meta.defaultFloodThreshold) return "DN3";
    return "DN4";
  }

  function isPriority(link, aggregation = state.aggregation, threshold = state.threshold, scenario = state.scenario) {
    const walking = link.walking?.frequency || 0;
    const flood = link.flood?.[scenario];
    return Boolean(flood && walking > threshold && Number(flood[aggregation]) > data.meta.defaultFloodThreshold);
  }

  function expectedMissing(threshold = state.threshold, aggregation = state.aggregation) {
    let missing = 0;
    data.links.forEach((link) => {
      if (!isPriority(link, aggregation, threshold, state.scenario)) return;
      data.meta.plans.forEach((plan) => {
        if (!link.effects?.[state.scenario]?.[plan]) missing += 1;
      });
    });
    return missing;
  }

  function currentPriorities() {
    return data.links.filter((link) => isPriority(link));
  }

  function queryRecordCount() {
    if (state.layer === "walking") return [data.meta.walkingRecords, "walking activity"];
    if (state.layer === "flood") return [data.links.filter((link) => link.flood?.[state.scenario]).length, "baseline flood"];
    if (state.layer === "priority") return [currentPriorities().length, "derived priority"];
    return [data.links.filter((link) => link.effects?.[state.scenario]?.[state.plan]).length, `${state.plan.toLowerCase()} effects`];
  }

  function updateMetrics() {
    const priorities = currentPriorities();
    const [visible, detail] = queryRecordCount();
    const missing = expectedMissing();
    $("#metric-links").textContent = data.meta.referenceLinks.toLocaleString();
    $("#metric-priority").textContent = priorities.length;
    $("#metric-priority-detail").textContent = `${state.scenario} · ${state.aggregation} · >${state.threshold}`;
    $("#metric-records").textContent = visible.toLocaleString();
    $("#metric-record-detail").textContent = detail;
    $("#metric-missing").textContent = missing;
    $("#metric-missing-detail").textContent = missing ? "expected combinations absent" : "all expected records present";
    $("#metric-missing").closest("article").classList.toggle("has-gap", missing > 0);
  }

  let map;
  let linkGroup;
  let selectionGroup;
  let networkBounds;

  function lineStyle(link) {
    const flood = link.flood?.[state.scenario];
    const priority = isPriority(link);
    if (state.layer === "walking") {
      return { color: walkColors[link.walking?.class] || "#cbd3dc", weight: link.walking?.class === "Q4" ? 4 : 2.6, opacity: .92 };
    }
    if (state.layer === "flood") {
      const cls = classifyFlood(flood?.[state.aggregation]);
      return { color: floodColors[cls], weight: cls === "DN4" ? 4.5 : 2.8, opacity: .9 };
    }
    if (state.layer === "priority") {
      return priority
        ? { color: "#ff5638", weight: 6, opacity: .96 }
        : { color: "#9eabb3", weight: 2.1, opacity: .38 };
    }
    if (!priority) return { color: "#9eabb3", weight: 2, opacity: .3 };
    const effect = link.effects?.[state.scenario]?.[state.plan];
    if (!effect) return { color: "#ff6b4a", weight: 6, opacity: 1, dashArray: "7 5" };
    const removal = Number(effect.dn4RemovalRate || 0);
    const color = removal >= .95 ? "#087e7c" : removal >= .3 ? "#26b8b1" : removal > 0 ? "#76b8ae" : "#344b64";
    return { color, weight: 5.5, opacity: .95 };
  }

  function latLngs(link) {
    return (link.coordinates || []).map(([lng, lat]) => [lat, lng]);
  }

  function renderMap() {
    if (!map || !window.L) return;
    linkGroup.clearLayers();
    selectionGroup.clearLayers();
    data.links.forEach((link) => {
      const coordinates = latLngs(link);
      if (coordinates.length < 2) return;
      const line = L.polyline(coordinates, lineStyle(link));
      line.bindTooltip(`Link ${link.id}`, { sticky: true, direction: "top", className: "link-tooltip" });
      line.on("click", () => selectLink(link.id, true));
      line.addTo(linkGroup);
    });
    const selected = byId.get(state.selectedId);
    if (selected && latLngs(selected).length > 1) {
      const baseStyle = lineStyle(selected);
      L.polyline(latLngs(selected), { color: "#111b2b", weight: Math.max(9, (baseStyle.weight || 3) + 5), opacity: .92 }).addTo(selectionGroup);
      L.polyline(latLngs(selected), { ...baseStyle, weight: Math.max(4, baseStyle.weight || 3), opacity: 1 }).addTo(selectionGroup);
    }
    $("#map-status-label").textContent = state.layer.toUpperCase();
    $("#map-status-scenario").textContent = state.scenario;
    renderLegend();
  }

  function renderLegend() {
    const legends = {
      walking: [
        ["Q1 · ≤25", walkColors.Q1], ["Q2 · 26–50", walkColors.Q2], ["Q3 · 51–100", walkColors.Q3], ["Q4 · >100", walkColors.Q4]
      ],
      flood: [
        ["Dry · <0.05 m", floodColors.Dry], ["DN1 · 0.05–0.15 m", floodColors.DN1], ["DN2 · 0.15–0.20 m", floodColors.DN2], ["DN3 · 0.20–0.30 m", floodColors.DN3], ["DN4 · >0.30 m", floodColors.DN4]
      ],
      priority: [["Q4 ∩ DN4 priority", "#ff5638"], ["Other reference links", "#9eabb3"]],
      intervention: [["Complete removal", "#087e7c"], ["Partial removal", "#26b8b1"], ["No DN4 removal", "#344b64"], ["Missing effect record", "#ff6b4a"]]
    };
    const title = state.layer === "flood" ? `${labels[state.aggregation]} classification` : `${state.layer} legend`;
    $("#map-legend").innerHTML = `<h3>${title.toUpperCase()}</h3>` + legends[state.layer].map(([label, color]) => `<div class="legend-key"><i style="--key-color:${color}"></i><span>${label}</span></div>`).join("");
  }

  function updateInspector() {
    const link = byId.get(state.selectedId);
    if (!link) return;
    const flood = link.flood?.[state.scenario];
    const priority = isPriority(link);
    $("#selected-link-title").textContent = `Link ${link.id}`;
    $("#selected-priority").textContent = priority ? "PRIORITY" : "NOT PRIORITY";
    $("#selected-priority").classList.toggle("not-priority", !priority);
    $("#link-meta").innerHTML = `<span>OSM <b>${link.osmId || "—"}</b></span><span>LENGTH <b>${fmt(link.lengthM, 1)} m</b></span><span>NODE <b>${link.fromNode || "—"}</b></span>`;
    $("#walking-value").textContent = (link.walking?.frequency || 0).toLocaleString();
    $("#walking-class").textContent = link.walking?.class || "—";
    $("#walking-record-ref").textContent = `leap:${link.recordUris.walking || "record unavailable"}`;
    $("#flood-scenario").textContent = state.scenario;
    $("#flood-max").textContent = fmt(flood?.max);
    $("#flood-p95").textContent = fmt(flood?.p95);
    $("#flood-mean").textContent = fmt(flood?.mean);
    $("#flood-class").textContent = flood ? classifyFlood(flood[state.aggregation]) : "—";
    $("#flood-record-ref").textContent = `leap:${link.recordUris.flood?.[state.scenario] || "record unavailable"}`;
    $("#effect-plan").textContent = state.plan;
    const effect = link.effects?.[state.scenario]?.[state.plan];
    const effectEl = $("#effect-content");
    if (effect) {
      effectEl.innerHTML = `
        <div class="effect-number">
          <div><small>POST-INTERVENTION MEAN DEPTH</small><strong>${fmt(effect.postMeanDepthM, 3)}</strong> <span>m</span></div>
          <div><small>MEAN DEPTH REDUCTION</small><strong>${fmt(effect.meanDepthReductionM, 3)}</strong> <span>m</span></div>
        </div>
        <div class="effect-bar" title="DN4 removal rate ${(effect.dn4RemovalRate * 100).toFixed(1)}%"><i style="--bar-width:${Math.min(100, effect.dn4RemovalRate * 100)}%"></i></div>
        <div class="record-ref">DN4 REMOVAL ${(effect.dn4RemovalRate * 100).toFixed(1)}% · leap:${link.recordUris.effects?.[state.scenario]?.[state.plan]}</div>`;
    } else {
      const message = priority ? "Expected for the current rule, but no plan-specific effect record is present." : "No effect record is expected because this link is outside the current priority set.";
      effectEl.innerHTML = `<div class="effect-absence">${message}</div>`;
    }
  }

  function selectLink(id, pan = false) {
    const normalized = String(id).replace(/\D/g, "");
    if (!byId.has(normalized)) return false;
    state.selectedId = normalized;
    updateInspector();
    renderMap();
    updateProvenance();
    if (pan && map) {
      const coords = latLngs(byId.get(normalized));
      if (coords.length) map.flyToBounds(L.latLngBounds(coords).pad(.9), { duration: .65, maxZoom: 17 });
    }
    return true;
  }

  function updateControls() {
    $$("[data-scenario]").forEach((button) => button.classList.toggle("is-active", button.dataset.scenario === state.scenario));
    $$("[data-layer]").forEach((button) => button.classList.toggle("is-active", button.dataset.layer === state.layer));
    $$("[data-aggregation]").forEach((button) => button.classList.toggle("is-active", button.dataset.aggregation === state.aggregation));
    $("#threshold-slider").value = state.threshold;
    $("#threshold-output").textContent = `> ${state.threshold}`;
    $("#plan-select").value = state.plan;
    $("#plan-field").hidden = state.layer !== "intervention";
  }

  function refreshAll() {
    updateControls();
    updateMetrics();
    updateInspector();
    renderMap();
    updateProvenance();
  }

  function showView(viewName) {
    state.view = viewName;
    $$(".mode-tab").forEach((button) => {
      const active = button.dataset.view === viewName;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-selected", String(active));
    });
    $$(".view").forEach((view) => view.classList.toggle("is-visible", view.id === `view-${viewName}`));
    if (viewName === "evidence" && map) setTimeout(() => map.invalidateSize(), 60);
  }

  function recordContext() {
    const link = byId.get(state.selectedId);
    const type = $("#prov-record-type")?.value || "flood";
    let componentName = "";
    let recordName = "";
    if (type === "walking") {
      componentName = link.walking?.component;
      recordName = link.recordUris.walking;
    } else if (type === "effect") {
      componentName = link.effects?.[state.scenario]?.[state.plan]?.component;
      recordName = link.recordUris.effects?.[state.scenario]?.[state.plan];
    } else {
      componentName = link.flood?.[state.scenario]?.component;
      recordName = link.recordUris.flood?.[state.scenario];
    }
    const component = data.components[componentName] || {};
    const activity = data.activities[component.activity] || {};
    const sourceName = activity.used?.find((name) => data.modelRuns?.[data.sources?.[name]?.modelRun]) || activity.used?.[0] || "SourceUnavailable";
    const source = data.sources?.[sourceName] || { uri: sourceName, label: humanize(sourceName) };
    const modelRun = data.modelRuns?.[source.modelRun] || { uri: source.modelRun || "ModelRunUnavailable", label: humanize(source.modelRun || "Model run unavailable") };
    const method = data.methods[activity.method] || { uri: activity.method || "MethodUnavailable", label: humanize(activity.method || "Method unavailable") };
    return { link, type, componentName, recordName, component, activity, sourceName, source, modelRun, method };
  }

  function nodeDetails(kind, title, uri, description, fields) {
    return { kind, title, uri, description, fields };
  }

  function updateProvenance() {
    if (!$("#provenance-rail")) return;
    const ctx = recordContext();
    $("#prov-link").textContent = `Link ${ctx.link.id}`;
    $("#prov-scenario").textContent = ctx.type === "walking" ? "All scenarios" : state.scenario;
    if (!ctx.recordName) {
      $("#provenance-rail").innerHTML = `<div class="effect-absence" style="grid-column:1/-1">No ${ctx.type} record is available for Link ${ctx.link.id} under the current query context. This absence is itself detectable by CQ5.</div>`;
      $("#provenance-detail").innerHTML = `<span class="detail-kicker">ABSENT RESOURCE</span><h2>No traceable record</h2><p>Change the record type or inspect a link with an available record.</p>`;
      return;
    }
    const nodes = [
      nodeDetails("Model run", ctx.modelRun.label, ctx.modelRun.uri, "The execution that generated the source analytical output.", { method: ctx.modelRun.method, agent: ctx.modelRun.agent }),
      nodeDetails("Source output", ctx.source.label, ctx.sourceName, "The native analytical output used by the mapping workflow.", { spatialSupport: ctx.source.spatialSupport, wasGeneratedBy: ctx.source.modelRun }),
      nodeDetails("Mapping activity", ctx.activity.label || humanize(ctx.component.activity), ctx.component.activity, "A PROV-O activity that transformed source evidence to the reference network.", { used: ctx.activity.used?.join(", "), agent: ctx.activity.agent }),
      nodeDetails("Method specification", ctx.method.label || humanize(ctx.activity.method), ctx.activity.method, ctx.method.rule || "Reusable mapping instructions applied by the activity.", { aggregation: ctx.method.aggregation?.join(", "), mapsFrom: ctx.method.from?.join(", ") }),
      nodeDetails("Evidence component", ctx.component.label || humanize(ctx.componentName), ctx.componentName, "A reusable dataset-level container for records sharing a semantic and analytical context.", { scenario: ctx.component.scenario || "All", recordCount: ctx.component.records?.length }),
      nodeDetails("Link evidence record", humanize(ctx.recordName), ctx.recordName, "The link-specific observation returned by the query.", { appliesToLink: `Link_${ctx.link.id}`, recordType: ctx.type }),
      nodeDetails("Reference link", `Link ${ctx.link.id}`, ctx.link.uri, "The common GeoSPARQL spatial unit used to connect heterogeneous evidence.", { osmIdentifier: ctx.link.osmId, lengthM: fmt(ctx.link.lengthM, 1) })
    ];
    $("#provenance-rail").innerHTML = nodes.map((node, index) => `
      <button type="button" class="prov-node${index === 5 ? " is-active" : ""}" data-prov-index="${index}">
        <small>${node.kind}</small><strong>${node.title}</strong><em>leap:${node.uri || "unavailable"}</em>
      </button>`).join("");
    const showDetail = (index) => {
      const node = nodes[index];
      $$(".prov-node").forEach((el) => el.classList.toggle("is-active", Number(el.dataset.provIndex) === index));
      $("#provenance-detail").innerHTML = `
        <span class="detail-kicker">${node.kind.toUpperCase()}</span>
        <h2>${node.title}</h2>
        <p>${node.description}</p>
        <dl><div><dt>Resource IRI</dt><dd>leap:${node.uri || "unavailable"}</dd></div>${Object.entries(node.fields || {}).filter(([, value]) => value !== undefined && value !== "").map(([key, value]) => `<div><dt>${humanize(key)}</dt><dd>${value}</dd></div>`).join("")}</dl>`;
    };
    $$(".prov-node").forEach((node) => node.addEventListener("click", () => showDetail(Number(node.dataset.provIndex))));
    showDetail(5);
  }

  function computeSensitivity() {
    data.meta.scenarios.forEach((scenario) => {
      let maxDn4 = 0, p95Dn4 = 0, maxPriority = 0, p95Priority = 0, changed = 0;
      data.links.forEach((link) => {
        const flood = link.flood?.[scenario];
        if (!flood) return;
        const maxClass = classifyFlood(flood.max);
        const p95Class = classifyFlood(flood.p95);
        if (maxClass === "DN4") maxDn4 += 1;
        if (p95Class === "DN4") p95Dn4 += 1;
        if (isPriority(link, "max", 100, scenario)) maxPriority += 1;
        if (isPriority(link, "p95", 100, scenario)) p95Priority += 1;
        if (maxClass !== p95Class) changed += 1;
      });
      const slug = scenario.toLowerCase();
      $(`#sens-${slug}-dn4`).textContent = `${maxDn4} → ${p95Dn4}`;
      $(`#sens-${slug}-priority`).textContent = `${maxPriority} → ${p95Priority}`;
      $(`#sens-${slug}-change`).textContent = changed;
    });
  }

  function waitForVisibleTiles(timeoutMs = 10000) {
    const images = [...document.querySelectorAll(".leaflet-tile")];
    const pending = images.filter((img) => !img.complete || img.naturalWidth === 0);
    if (!pending.length) return Promise.resolve();
    const tilesReady = Promise.all(pending.map((img) => new Promise((resolve) => {
      img.addEventListener("load", resolve, { once: true });
      img.addEventListener("error", resolve, { once: true });
    })));
    const timeout = new Promise((resolve) => window.setTimeout(resolve, timeoutMs));
    return Promise.race([tilesReady, timeout]);
  }

  async function downloadHdScreenshot() {
    const button = $("#hd-capture");
    const note = $("#capture-note");
    if (!button) return;
    if (typeof window.html2canvas !== "function") {
      window.alert("The screenshot component could not be loaded. Check the internet connection, reload the page, and try again.");
      return;
    }

    const oldLabel = button.innerHTML;
    button.disabled = true;
    button.innerHTML = '<span aria-hidden="true">…</span><span class="capture-label">Preparing PNG</span><b>3×</b>';
    note?.classList.add("is-visible");

    try {
      await waitForVisibleTiles();
      await new Promise((resolve) => window.setTimeout(resolve, 350));
      await new Promise((resolve) => window.requestAnimationFrame(() => window.requestAnimationFrame(resolve)));

      const sourceVectorCanvases = [...document.querySelectorAll(".leaflet-overlay-pane canvas")];
      const canvas = await window.html2canvas(document.documentElement, {
        scale: 3,
        useCORS: true,
        allowTaint: false,
        backgroundColor: "#f6f8f8",
        logging: false,
        imageTimeout: 15000,
        width: window.innerWidth,
        height: window.innerHeight,
        windowWidth: window.innerWidth,
        windowHeight: window.innerHeight,
        scrollX: 0,
        scrollY: -window.scrollY,
        onclone(clonedDocument) {
          const clonedVectorCanvases = [...clonedDocument.querySelectorAll(".leaflet-overlay-pane canvas")];
          sourceVectorCanvases.forEach((sourceCanvas, index) => {
            const clonedCanvas = clonedVectorCanvases[index];
            if (!clonedCanvas) return;
            try {
              clonedCanvas.width = sourceCanvas.width;
              clonedCanvas.height = sourceCanvas.height;
              clonedCanvas.getContext("2d")?.drawImage(sourceCanvas, 0, 0);
            } catch (error) {
              console.warn("Could not copy a Leaflet vector canvas.", error);
            }
          });
        },
        ignoreElements(element) {
          return element.dataset?.html2canvasIgnore === "true";
        }
      });

      const filename = `LEAP_${state.view}_${state.scenario}_Link_${state.selectedId}_HD.png`;
      const link = document.createElement("a");
      link.download = filename;
      link.href = canvas.toDataURL("image/png", 1);
      document.body.appendChild(link);
      link.click();
      link.remove();
    } catch (error) {
      console.error(error);
      window.alert("The PNG could not be generated. Wait until the map is fully visible, then try again.");
    } finally {
      button.disabled = false;
      button.innerHTML = oldLabel;
      note?.classList.remove("is-visible");
    }
  }

  function initMap() {
    if (!window.L) {
      $("#map").innerHTML = '<div style="padding:30px">The OpenStreetMap view could not be initialized.</div>';
      return;
    }
    map = L.map("map", { zoomControl: true, preferCanvas: true });
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 20,
      crossOrigin: "anonymous",
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
    }).addTo(map);
    linkGroup = L.layerGroup().addTo(map);
    selectionGroup = L.layerGroup().addTo(map);
    const allPoints = data.links.flatMap((link) => latLngs(link));
    networkBounds = L.latLngBounds(allPoints);
    map.fitBounds(networkBounds.pad(.07));
    renderMap();
  }

  function bindEvents() {
    $$(".mode-tab").forEach((button) => button.addEventListener("click", () => showView(button.dataset.view)));
    $$("[data-scenario]").forEach((button) => button.addEventListener("click", () => { state.scenario = button.dataset.scenario; refreshAll(); }));
    $$("[data-layer]").forEach((button) => button.addEventListener("click", () => { state.layer = button.dataset.layer; refreshAll(); }));
    $$("[data-aggregation]").forEach((button) => button.addEventListener("click", () => { state.aggregation = button.dataset.aggregation; refreshAll(); }));
    $("#threshold-slider").addEventListener("input", (event) => { state.threshold = Number(event.target.value); refreshAll(); });
    $("#plan-select").addEventListener("change", (event) => { state.plan = event.target.value; refreshAll(); });
    $("#completeness-preset").addEventListener("click", () => { state.threshold = 80; state.layer = "intervention"; state.scenario = "BUI09"; selectLink("648", true); refreshAll(); });
    $("#fit-map").addEventListener("click", () => map?.fitBounds(networkBounds.pad(.07)));
    $("#link-search").addEventListener("search", (event) => selectLink(event.target.value, true));
    $("#link-search").addEventListener("keydown", (event) => {
      if (event.key !== "Enter") return;
      if (!selectLink(event.target.value, true)) {
        event.target.setCustomValidity("No matching reference link");
        event.target.reportValidity();
        setTimeout(() => event.target.setCustomValidity(""), 1300);
      }
    });
    $("#trace-selected").addEventListener("click", () => showView("provenance"));
    $("#hd-capture").addEventListener("click", downloadHdScreenshot);
    $("#prov-record-type").addEventListener("change", updateProvenance);
    $("#inspect-gap").addEventListener("click", () => {
      state.threshold = 80; state.aggregation = "max"; state.scenario = "BUI09"; state.layer = "intervention"; showView("evidence"); selectLink("648", true); refreshAll();
    });
    $("#inspect-sensitivity").addEventListener("click", () => {
      state.threshold = 100; state.aggregation = "max"; state.scenario = "BUI09"; state.layer = "flood"; showView("evidence"); selectLink("1190", true); refreshAll();
    });
  }

  $("#header-record-count").textContent = (data.meta.walkingRecords + data.meta.baselineFloodRecords + data.meta.priorityRecords + data.meta.interventionEffectRecords).toLocaleString();
  bindEvents();
  computeSensitivity();
  refreshAll();
  initMap();
})();
