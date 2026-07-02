import type { VokkDesktopApi } from "../../shared/api";

declare global {
  interface Window {
    vokk: VokkDesktopApi;
  }
}
