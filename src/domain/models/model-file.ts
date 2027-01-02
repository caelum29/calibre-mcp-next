// The two search models are eight files, each pinned by repository, commit and sha256 (#849), so
// what is downloaded is what the Baseline ranked with.

/** One file of a model: where it is pinned and what it must be. */
export interface ModelFile {
  /** The Hugging Face repository, `owner/name`; also its folder in the models folder. */
  repository: string;
  commit: string;
  /** The path inside the repository. */
  path: string;
  bytes: number;
  sha256: string;
}

/** The size of the files together. */
export const totalBytes = (files: readonly ModelFile[]): number => files.reduce((sum, file) => sum + file.bytes, 0);

/** The address a file is fetched from: its commit, never a branch. */
export function modelFileUrl({ repository, commit, path }: ModelFile): string {
  return `https://huggingface.co/${repository}/resolve/${commit}/${path}`;
}
