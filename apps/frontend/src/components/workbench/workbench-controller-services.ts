import {
  cancelJob,
  resolvePlaneQuad2dJobInput,
  resolvePlaneTriangle2dJobInput,
  resolveTruss2dJobInput,
  resolveTruss3dJobInput,
} from "@/lib/api";
import { requestChatCompletionPlan } from "@/lib/assistant/openai-compatible";
import { browserWorkbenchDocuments, downloadTextFile } from "@/components/workbench/workbench-file-helpers";
import { defaultWorkbenchHeadlessWorkflowBackendService } from "@/lib/workbench/headless-workflow-backend-service";
import {
  workbenchProjectLibraryBackendService,
} from "@/lib/workbench/project-library-backend-service";
import {
  workbenchAdminDataBackendService,
} from "@/lib/workbench/admin-data-backend-service";
import { workbenchStoreBackendService } from "@/lib/workbench/store-backend-service";
import { defaultWorkbenchRuntimeBackedBackendServices } from "@/lib/workbench/backend-service-composer";

export const defaultWorkbenchServices = {
  assistantPlanProvider: requestChatCompletionPlan,
  projectLibraryBackendService: workbenchProjectLibraryBackendService,
  adminDataBackendService: workbenchAdminDataBackendService,
  studyReadback: defaultWorkbenchRuntimeBackedBackendServices.studyReadback,
  documents: browserWorkbenchDocuments,
  headlessWorkflow: defaultWorkbenchHeadlessWorkflowBackendService,
  storeBackendService: workbenchStoreBackendService,
  cancelJob, downloadTextFile,
  resolveTruss2dJobInput, resolveTruss3dJobInput, resolvePlaneQuad2dJobInput, resolvePlaneTriangle2dJobInput,
};

export type WorkbenchServices = typeof defaultWorkbenchServices;
