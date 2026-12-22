import type { WorkbenchFrontendDslVarReference } from "./workbench-script-dsl-expressions.ts";

export const DSL_VERSION = "kyuubiki.frontend-dsl/v1";
export const WORKBENCH_FRONTEND_DSL_REPORT_PREFIX = "[layout-report]";

export type WorkbenchFrontendDslStep =
  | { kind: "invoke"; action: string; payload?: Record<string, unknown> }
  | { kind: "macro"; macroId: string; payload?: Record<string, unknown> }
  | { kind: "run_recipe"; recipeId: string; payload?: Record<string, unknown>; assign?: string; message?: string }
  | { kind: "expect_action"; action: string; message?: string }
  | { kind: "expect_macro"; macroId: string; message?: string }
  | { kind: "expect_recipe"; recipeId: string; message?: string }
  | { kind: "capture_action_catalog"; assign: string; category?: string; risk?: string; message?: string }
  | { kind: "capture_recipe_catalog"; assign: string; category?: string; risk?: string; message?: string }
  | { kind: "emit_parity_report"; assign?: string; message?: string }
  | { kind: "log"; message: string }
  | { kind: "sleep"; seconds: number }
  | { kind: "capture_now"; assign: string; message?: string }
  | { kind: "capture_state"; key: string; assign: string; message?: string }
  | { kind: "assert_selector"; selector: string; value?: string | WorkbenchFrontendDslVarReference; message?: string }
  | { kind: "capture_selector_count"; selector: string; assign: string; value?: string | WorkbenchFrontendDslVarReference; message?: string }
  | { kind: "capture_selector_text"; selector: string; assign: string; value?: string | WorkbenchFrontendDslVarReference; message?: string }
  | { kind: "expect_selector_text"; selector: string; value?: string | WorkbenchFrontendDslVarReference; equals?: string | WorkbenchFrontendDslVarReference; includes?: string | WorkbenchFrontendDslVarReference; message?: string }
  | { kind: "expect_selector_count"; selector: string; value?: string | WorkbenchFrontendDslVarReference; equals?: number | WorkbenchFrontendDslVarReference; minimum?: number | WorkbenchFrontendDslVarReference; message?: string }
  | { kind: "expect_selector_exists_all"; selectors: Array<{ selector: string; value?: string | WorkbenchFrontendDslVarReference }>; message?: string }
  | { kind: "expect_state"; key: string; equals?: string | number | boolean | null; includes?: string; message?: string }
  | { kind: "branch_equals"; key: string; equals: string | number | boolean | null; then: WorkbenchFrontendDslStep[]; else?: WorkbenchFrontendDslStep[] }
  | { kind: "foreach_state_list"; key: string; item: string; steps: WorkbenchFrontendDslStep[]; else?: WorkbenchFrontendDslStep[] }
  | { kind: "wait_for_message"; text: string; timeout?: number; interval?: number }
  | { kind: "wait_for_job_done"; timeout?: number; interval?: number };

export type WorkbenchFrontendDslDocument = {
  dsl_version: typeof DSL_VERSION;
  name: string;
  steps: WorkbenchFrontendDslStep[];
};
