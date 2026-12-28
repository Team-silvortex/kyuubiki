export function bindHubLibraryControls(params) {
    const { elements, state, renderHubWorkloadLibrary, renderWorkflowCatalog } = params;
    const scheduleRender = (render) => {
        let frame = 0;
        return () => {
            if (frame) {
                window.cancelAnimationFrame(frame);
            }
            frame = window.requestAnimationFrame(() => {
                frame = 0;
                render();
            });
        };
    };
    const scheduleWorkflowCatalogRender = scheduleRender(renderWorkflowCatalog);
    const scheduleWorkloadLibraryRender = scheduleRender(renderHubWorkloadLibrary);
    elements.workloadFilterButtons.forEach((button) => {
        button.addEventListener("click", () => {
            state.workloadFilter = button.dataset.workloadFilter || "all";
            renderHubWorkloadLibrary();
        });
    });
    elements.workloadFamilyFilterButtons.forEach((button) => {
        button.addEventListener("click", () => {
            state.workloadFamilyFilter = button.dataset.workloadFamilyFilter || "all";
            renderHubWorkloadLibrary();
        });
    });
    elements.workflowCatalogSearch?.addEventListener("input", () => {
        scheduleWorkflowCatalogRender();
    });
    elements.workloadLibrarySearch?.addEventListener("input", () => {
        scheduleWorkloadLibraryRender();
    });
    elements.librarySearchClear?.addEventListener("click", () => {
        if (elements.workloadLibrarySearch) {
            elements.workloadLibrarySearch.value = "";
            elements.workloadLibrarySearch.focus();
        }
        renderHubWorkloadLibrary();
    });
    elements.workflowCatalogSearchClear?.addEventListener("click", () => {
        if (elements.workflowCatalogSearch) {
            elements.workflowCatalogSearch.value = "";
            elements.workflowCatalogSearch.focus();
        }
        renderWorkflowCatalog();
    });
}
