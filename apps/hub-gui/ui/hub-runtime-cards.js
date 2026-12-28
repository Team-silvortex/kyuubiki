// Keep Hub's active language pack and user overrides authoritative.
export function hubRuntimeLabels(copy) {
    const { fields, local, targets } = copy.panels.runtimes;
    const { status, observe } = copy.panels;
    return {
        ...fields, title: local.title, frontend: local.frontend, controlPlane: local.controlPlane,
        status: local.status, agents: local.agents, deployment: copy.nav.deploy, health: observe.health.title,
        local: status.local, cloud: status.cloud, distributed: status.distributed, degraded: status.degraded,
        remote: targets.title, managed: targets.managed, mesh: targets.mesh, all: copy.library.all,
    };
}
