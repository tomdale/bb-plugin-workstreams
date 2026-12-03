import "@get-bb/plugin-sdk/app";
import type { ComponentType } from "react";

// BB still renders this legacy slot. Pin, Snooze, and Archive use it for their
// own header controls; the thread action registry puts contributions in a shared button.
declare module "@get-bb/plugin-sdk/app" {
  export interface PluginThreadHeaderActionProps {
    threadId: string;
    projectId: string;
    isCompactViewport: boolean;
  }

  export interface PluginThreadHeaderActionRegistration {
    id: string;
    title: string;
    component: ComponentType<PluginThreadHeaderActionProps>;
  }

  interface PluginAppSlots {
    experimental_threadHeaderAction?(
      registration: PluginThreadHeaderActionRegistration,
    ): void;
  }
}
