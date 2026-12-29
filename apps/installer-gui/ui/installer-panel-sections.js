function topLevelBlock(root, selector) {
  let node = root.querySelector(selector);
  while (node?.parentElement && node.parentElement !== root) {
    node = node.parentElement;
  }
  return node?.parentElement === root ? node : null;
}

function sectionTabs(root) {
  const tabs = Array.from(root.querySelectorAll("[data-installer-section-target]"));
  const sections = Array.from(root.querySelectorAll("[data-installer-section]"));
  const names = new Set(sections.map(section => section.dataset.installerSection));
  const available = tabs.filter(tab => !tab.hidden && !tab.matches(":disabled") && names.has(tab.dataset.installerSectionTarget));
  return { tabs, sections, available };
}

export function activateSection(root, name) {
  const { tabs, sections, available } = sectionTabs(root);
  if (!available.some(tab => tab.dataset.installerSectionTarget === name)) return;
  const changing = root.dataset.activeInstallerSection !== name;
  tabs.forEach((button) => {
    const active = button.dataset.installerSectionTarget === name;
    button.classList.toggle("installer-section-tab--active", active);
    button.setAttribute("aria-selected", String(active));
    button.tabIndex = active ? 0 : -1;
  });
  sections.forEach((section) => {
    const active = section.dataset.installerSection === name;
    section.classList.toggle("installer-panel-section--active", active);
    section.hidden = !active;
    if (active && changing) {
      section.scrollTop = 0;
    }
  });
  if (changing) root.dataset.activeInstallerSection = name;
}

export function mountInstallerPanelSections(root, config) {
  if (!root || root.dataset.installerSectionsMounted === "true") {
    return;
  }

  const nav = document.createElement("div");
  nav.className = "installer-section-nav";
  nav.dataset.installerSectionNav = "";
  nav.setAttribute("role", "tablist");
  nav.setAttribute("aria-label", config.label);

  config.sections.forEach((definition, index) => {
    const button = document.createElement("button");
    button.className = "installer-section-tab";
    button.type = "button";
    button.dataset.installerSectionTarget = definition.name;
    button.id = `${root.id}-${definition.name}-tab`;
    button.textContent = definition.label;
    button.setAttribute("role", "tab");
    button.setAttribute("aria-controls", `${root.id}-${definition.name}-section`);
    button.addEventListener("click", () => activateSection(root, definition.name));
    nav.appendChild(button);

    const section = document.createElement("section");
    section.className = "installer-panel-section";
    section.dataset.installerSection = definition.name;
    section.id = `${root.id}-${definition.name}-section`;
    section.setAttribute("role", "tabpanel");
    section.setAttribute("aria-labelledby", button.id);

    const blocks = new Set(
      definition.anchors.map((selector) => topLevelBlock(root, selector)).filter(Boolean),
    );
    blocks.forEach((block) => section.appendChild(block));
    root.appendChild(section);

    if (index === 0) {
      button.classList.add("installer-section-tab--active");
    }
  });

  nav.addEventListener("keydown", (event) => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) {
      return;
    }
    const { available: tabs } = sectionTabs(root);
    if (!tabs.length) return;
    const current = tabs.indexOf(document.activeElement);
    let next = tabs[0];
    if (event.key === "End") next = tabs.at(-1);
    if (event.key === "ArrowRight") next = tabs[current + 1] ?? tabs[0];
    if (event.key === "ArrowLeft") next = tabs.at(Math.max(0, current) - 1);
    event.preventDefault();
    next.focus();
    activateSection(root, next.dataset.installerSectionTarget);
  });

  const header = root.querySelector(":scope > .section-header");
  header?.insertAdjacentElement("afterend", nav);
  root.classList.add("panel--sectioned");
  root.dataset.installerSectionsMounted = "true";
  const initial = config.sections.find(item => item.name === config.defaultSection) ?? config.sections[0];
  if (initial) activateSection(root, initial.name);
}
