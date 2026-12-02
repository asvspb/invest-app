import { createApp } from "vue";
import App from "./App.vue";

/** Mounts the (still empty) Vue root; the vanilla UI keeps owning the page until stage 2. */
export function mountVueApp(): void {
  const el = document.getElementById("vue-root");
  if (!el) throw new Error("[vue] missing #vue-root");
  createApp(App).mount(el);
}
