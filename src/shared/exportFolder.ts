export const EXPORT_FOLDER_CHANNELS = { get: 'export-folder:get', choose: 'export-folder:choose', reset: 'export-folder:reset' } as const;
/** Where finished videos are saved. No name means each project's own folder. The window gets the name, not where it is. */
export type ExportFolderStatus = { readonly name: string | null; readonly missing?: true };
