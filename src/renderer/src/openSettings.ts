import type { SettingsSectionId } from './SettingsWorkspace';

/** Settings are a page of the app. Something deep inside another page can ask for one of their sections. */
export const OPEN_SETTINGS_EVENT = 'openscene-open-settings';
export function openSettings(section: SettingsSectionId): void {
  window.dispatchEvent(new CustomEvent(OPEN_SETTINGS_EVENT, { detail: section }));
}
