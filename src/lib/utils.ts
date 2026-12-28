export function cn(...classes: Array<string | false | null | undefined>): string {
  return classes.filter(Boolean).join(' ');
}

export function formatIST(isoString: string | null | undefined): string {
  if (!isoString) return 'Not checked yet';
  try {
    const date = new Date(isoString);
    if (Number.isNaN(date.getTime())) return 'Invalid date';
    return (
      new Intl.DateTimeFormat('en-IN', {
        timeZone: 'Asia/Kolkata',
        year: 'numeric',
        month: 'short',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: true,
      }).format(date) + ' IST'
    );
  } catch {
    return isoString;
  }
}

export function formatISTShort(isoString: string | null | undefined): string {
  if (!isoString) return '—';
  try {
    const date = new Date(isoString);
    if (Number.isNaN(date.getTime())) return '—';
    return (
      new Intl.DateTimeFormat('en-IN', {
        timeZone: 'Asia/Kolkata',
        month: 'short',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hour12: true,
      }).format(date) + ' IST'
    );
  } catch {
    return isoString;
  }
}

export function formatDuration(minutes: number | null): string {
  if (minutes === null || minutes === undefined) return 'Ongoing';
  if (minutes < 1) return '< 1 min';
  if (minutes < 60) return `${Math.round(minutes)} min`;
  const hrs = Math.floor(minutes / 60);
  const mins = Math.round(minutes % 60);
  return mins > 0 ? `${hrs}h ${mins}m` : `${hrs}h`;
}

export function exportToCSV(filename: string, headers: string[], rows: Array<Array<string | number | null>>): void {
  const escapeCell = (val: string | number | null) => {
    let str = val === null || val === undefined ? '' : String(val);
    const trimmed = str.replace(/^ +/, '');
    if (str && (/^[=+\-@\t\r]/.test(str) || /^[=+\-@\t\r]/.test(trimmed))) {
      str = `'${str}`;
    }
    if (/[",\n\r]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  const csv = [headers.map(escapeCell).join(','), ...rows.map((r) => r.map(escapeCell).join(','))].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function redactSecretsInText(input: string): string {
  return input
    .replace(/("?(?:authorization|token|api[_-]?key|secret|password|cookie|x-api-key)"?\s*:\s*")([^"]+)(")/gi, '$1[REDACTED]$3')
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, '$1[REDACTED]');
}
