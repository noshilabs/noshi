// ni-desktop-ui — class names joined, falsy ones dropped.

export const cn = (...xs: (string | false | null | undefined | 0)[]): string => xs.filter(Boolean).join(' ');
