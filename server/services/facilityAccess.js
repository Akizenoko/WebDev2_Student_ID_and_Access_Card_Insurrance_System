// Central access policy: which facilities a student is entitled to by default.
// Edit the rules here when new lab courses or lab facilities are added.

export const COMMON_FACILITY_CODES = ['GATE-MAIN', 'LIB-MAIN', 'REG-OFFICE'];

// Each rule matches a program (or its college) and adds the lab facilities
// that course needs. Multiple rules can apply to the same student.
const LAB_RULES = [
  {
    codes: ['LAB-COMP'],
    pattern: /computer science|information technology|information system|software|computing|informatics/i,
  },
  {
    codes: ['LAB-CHEM', 'LAB-SCI'],
    pattern: /chemistry|chemical/i,
  },
  {
    codes: ['LAB-SCI'],
    pattern: /biology|physics|science|biochemistry|microbiology|environmental/i,
  },
  {
    codes: ['LAB-SCI'],
    pattern: /engineering|nursing|medical techn|pharmacy|criminology|forensic/i,
  },
];

export function facilityCodesForStudent(program, college) {
  const text = `${program || ''} ${college || ''}`;
  const codes = [...COMMON_FACILITY_CODES];
  for (const rule of LAB_RULES) {
    if (rule.pattern.test(text)) codes.push(...rule.codes);
  }
  return [...new Set(codes)];
}
