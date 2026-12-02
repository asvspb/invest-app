// `.vue` imports are typed by vue-tsc, which is incompatible with TS 7;
// this shim keeps `tsc --noEmit` green until SFC types land (stage 2).
declare module "*.vue" {
  import type { DefineComponent } from "vue";
  const component: DefineComponent;
  export default component;
}
