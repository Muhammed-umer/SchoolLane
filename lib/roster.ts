import { emailPattern } from './validation';

export type ParsedRow = {
  line: number;
  studentName: string;
  rollNumber: string;
  parentName: string;
  emails: string[];
  problem?: string;
};
export const template =
  'Student name,Roll number,Parent name,Parent email,Second parent email\n' +
  'Aisha Khan,12,Farah Khan,farah.khan@example.com,\n' +
  'Rahul Menon,13,,,\n';

const key = (value: unknown) => String(value ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"') quoted = true;
    else if (char === ',' || char === ';' || char === '\t') {
      row.push(cell);
      cell = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += char;
  }
  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

/** Finds the columns by header name so schools can use their own layout and column order. */
export function toRows(table: unknown[][]): { rows: ParsedRow[]; missing?: string } {
  // The header row is the first one naming a student column or an email column.
  const headerIndex = table.findIndex((row) =>
    row.some((cell) => {
      const name = key(cell);
      return name.includes('email') || name.includes('student') || name === 'name' || name === 'fullname';
    }),
  );
  if (headerIndex < 0) return { rows: [], missing: 'Add a header row with a “Student name” column.' };
  const header = table[headerIndex].map(key);
  const find = (test: (name: string) => boolean) => header.findIndex(test);
  const nameColumn = (() => {
    const student = find((name) => name.includes('student') || name.includes('child') || name.includes('pupil'));
    return student >= 0 && !header[student].includes('email') && !header[student].includes('roll')
      ? student
      : find((name) => name === 'name' || name === 'studentname' || name === 'fullname');
  })();
  if (nameColumn < 0) return { rows: [], missing: 'Add a “Student name” column.' };
  const rollColumn = find((name) => name.includes('roll') || name.includes('admission'));
  const parentColumn = find(
    (name) => (name.includes('parent') || name.includes('guardian')) && name.includes('name'),
  );
  const emailColumns = header
    .map((name, index) => (name.includes('email') ? index : -1))
    .filter((index) => index >= 0)
    .slice(0, 2);
  const cell = (row: unknown[], index: number) => (index >= 0 ? String(row[index] ?? '').trim() : '');
  const rows = table
    .slice(headerIndex + 1)
    .map((row, offset) => {
      const emails = emailColumns.map((index) => cell(row, index).toLowerCase()).filter(Boolean);
      const parsed: ParsedRow = {
        line: headerIndex + offset + 2,
        studentName: cell(row, nameColumn).replace(/\s+/g, ' '),
        rollNumber: cell(row, rollColumn).replace(/\.0$/, ''),
        parentName: cell(row, parentColumn),
        emails: [...new Set(emails)],
      };
      if (!parsed.studentName && !parsed.emails.length) return null;
      if (!parsed.studentName) parsed.problem = 'Student name is missing';
      else if (parsed.studentName.length > 100) parsed.problem = 'Student name is too long';
      else if (parsed.emails.some((email) => !emailPattern.test(email))) parsed.problem = 'Email is not valid';
      else if (parsed.rollNumber.length > 20) parsed.problem = 'Roll number is too long';
      return parsed;
    })
    .filter((row): row is ParsedRow => row !== null);
  return { rows };
}

