/** How far files that are being added to a project are. */
export type AssetImportProgress = {
  readonly projectId: string;
  readonly filesDone: number;
  readonly filesTotal: number;
  readonly bytesDone: number;
  readonly bytesTotal: number;
};
