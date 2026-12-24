import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { familyMemberPayload, familyMemberSchema } from '../src/features/member-portal/familyMemberForm.ts';

// A family head adds a person in the member portal: the same details, and the same required ones, as the admin's form.
const required = { name: 'Aisha', nameMl: 'ആയിഷ', gender: 'female', dateOfBirth: '2012-05-01', phone: '9876543210' };
const wrongFields = (values: Record<string, unknown>) => {
  const result = familyMemberSchema.safeParse(values);
  return result.success ? [] : [...new Set(result.error.issues.map((issue) => String(issue.path[0])))].sort();
};

describe("the family head's Add member form", () => {
  test('asks for the name, name in Malayalam, gender, date of birth and phone', () => {
    assert.deepEqual(wrongFields({ name: '' }), ['dateOfBirth', 'gender', 'name', 'nameMl', 'phone']);
    assert.deepEqual(wrongFields(required), []);
    assert.deepEqual(wrongFields({ ...required, relationship: 'other' }), ['relationshipOther']);
  });

  test('untouched optional fields (blank, or NaN from a number box) are accepted and not sent', () => {
    const blank = {
      ...required, relationship: '', relationshipOther: '', maritalStatus: '', marriageCount: NaN, bloodGroup: '', healthStatus: '',
      healthNotes: '', education: '', educationOther: '', externalInstitution: '', occupation: '', occupationSector: '',
      monthlyIncomeRange: '', skills: '',
    };
    assert.deepEqual(familyMemberPayload(familyMemberSchema.parse(blank)), required);
  });

  test('every answer is sent, skills as a list and "Other" as what was typed', () => {
    const payload = familyMemberPayload(
      familyMemberSchema.parse({
        ...required, relationship: 'other', relationshipOther: 'Niece', maritalStatus: 'married', marriageCount: 1, bloodGroup: 'O +ve',
        healthStatus: 'chronic', healthNotes: 'Asthma', education: 'other', educationOther: 'B.Tech', externalInstitution: 'Farook College',
        occupation: 'Teacher', occupationSector: 'private', monthlyIncomeRange: '10k_25k', skills: 'tailoring, driving,',
      })
    );
    assert.deepEqual(payload, {
      ...required, relationship: 'other', relationshipOther: 'Niece', maritalStatus: 'married', marriageCount: 1, bloodGroup: 'O +ve',
      healthStatus: 'chronic', healthNotes: 'Asthma', education: 'B.Tech', externalInstitution: 'Farook College',
      occupation: 'Teacher', occupationSector: 'private', monthlyIncomeRange: '10k_25k', skills: ['tailoring', 'driving'],
    });
  });

  test('answers to a question that is no longer shown are not sent', () => {
    const payload = familyMemberPayload(
      familyMemberSchema.parse({
        ...required, relationship: 'son', relationshipOther: 'Niece', maritalStatus: 'single', marriageCount: 2, healthStatus: 'healthy', healthNotes: 'old',
      })
    );
    assert.deepEqual(payload, { ...required, relationship: 'son', maritalStatus: 'single', healthStatus: 'healthy' });
  });
});
