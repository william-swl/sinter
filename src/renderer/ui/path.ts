/** Paths come from the OS (`C:\Users\me\proj`) or from the workspace (`raw/a.md`); both separators split them. */
export const pathParts = (path: string): string[] => path.split(/[/\\]/)
export const baseName = (path: string): string => pathParts(path).pop() ?? path
