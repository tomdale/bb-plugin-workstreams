import type { ComponentType, ReactNode } from "react";

// The published SDK we build against predates these slots. Registration is
// optional, and the host supplies the components when it renders the slots.
declare module "@get-bb/plugin-sdk/app" {
  export interface ExperimentalThreadContextCardProps {
    threadId: string;
    projectId: string;
    environment: unknown;
  }

  export type ExperimentalThreadInfoProps = ExperimentalThreadContextCardProps;

  interface ThreadInfoRegistration {
    id: string;
    group: string;
    order?: number;
    component: ComponentType<ExperimentalThreadInfoProps>;
  }

  export interface ExperimentalInfoSectionProps {
    label: string;
    count?: number;
    accessory?: ReactNode;
    trailing?: ReactNode;
    children: ReactNode;
  }
  export const experimental_InfoSection: ComponentType<ExperimentalInfoSectionProps>;

  export interface ExperimentalDetailRowProps {
    label: ReactNode;
    icon?: string;
    align?: "center" | "start";
    children: ReactNode;
  }
  export const experimental_DetailRow: ComponentType<ExperimentalDetailRowProps>;

  export interface PluginAppSlots {
    experimental_threadInfoRow?(registration: ThreadInfoRegistration): void;
    experimental_threadInfoSection?(registration: ThreadInfoRegistration): void;
    experimental_threadContextItem?(registration: {
      id: string;
      title: string;
      group: string;
      order?: number;
      card: { section: ComponentType<ExperimentalThreadContextCardProps> };
    }): void;
  }
}
