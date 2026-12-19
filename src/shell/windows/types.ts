import type { ComponentType } from "react";
import type { WindowInstance } from "@/app/store";

export interface WindowContentProps {
    window: WindowInstance;
    params: Record<string, unknown>;
}

export interface WindowDefinition {
    component: ComponentType<WindowContentProps>;
    title: (params: Record<string, unknown>) => string;
}

export type { WindowInstance };
