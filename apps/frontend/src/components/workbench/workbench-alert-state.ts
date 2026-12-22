"use client";

import type { Dispatch, SetStateAction } from "react";

export type WorkbenchAlertTone = "info" | "warning" | "error";

export type WorkbenchAlertItem = {
  id: string;
  message: string;
  tone?: WorkbenchAlertTone;
  onDismiss?: () => void;
};

export type WorkbenchAlertStateSetter = Dispatch<SetStateAction<WorkbenchAlertItem[]>>;

export function dismissWorkbenchAlert(setAlerts: WorkbenchAlertStateSetter, alertId: string) {
  setAlerts((current) => current.filter((alert) => alert.id !== alertId));
}

export function upsertWorkbenchAlert(
  setAlerts: WorkbenchAlertStateSetter,
  alert: WorkbenchAlertItem,
) {
  setAlerts((current) => [...current.filter((entry) => entry.id !== alert.id), alert]);
}
