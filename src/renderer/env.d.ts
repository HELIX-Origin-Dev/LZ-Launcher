/// <reference types="vite/client" />

/**
 * Ambient module declarations for non-code imports in the renderer.
 *
 * `vite/client` covers most asset types; the SCSS module declarations below
 * give CSS Modules a real type instead of `any`, so a typo in a class name is
 * a compile error rather than an undefined style at runtime.
 */

declare module '*.module.scss' {
  const classes: Readonly<Record<string, string>>;
  export default classes;
}

declare module '*.module.css' {
  const classes: Readonly<Record<string, string>>;
  export default classes;
}

// Plain stylesheets carry no meaningful shape — importing them is side-effect only.
declare module '*.scss' {
  const css: string;
  export default css;
}

declare module '*.css' {
  const css: string;
  export default css;
}
