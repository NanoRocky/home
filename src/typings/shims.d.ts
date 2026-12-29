export {};

declare module "*.vue" {
  import type { DefineComponent } from "vue";
  const component: DefineComponent<object, object, unknown>;
  export default component;
}

declare module "vue" {
  interface ComponentCustomProps {
    id?: string;
    onClick?: (event: MouseEvent) => void;
    onSubmit?: (event: Event) => void;
    onMousedown?: (event: MouseEvent) => void;
  }
}

declare module "*.js" {
  const value: unknown;
  export default value;
}

declare module "*.json" {
  const value: Record<string, unknown>;
  export default value;
}

declare global {
  const $openList: () => void;
}
