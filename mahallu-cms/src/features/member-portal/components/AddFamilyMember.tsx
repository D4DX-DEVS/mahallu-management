import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { FiUserPlus } from 'react-icons/fi';
import Button from '@/components/ui/Button';
import DatePicker from '@/components/ui/DatePicker';
import FormSection from '@/components/ui/FormSection';
import Input from '@/components/ui/Input';
import Select from '@/components/ui/Select';
import Modal from '@/components/ui/Modal';
import Alert from '@/components/ui/Alert';
import { memberPortalService } from '@/services/memberPortalService';
import { toast } from '@/store/toastStore';
import { errorMessage } from '@/utils/errors';
import { sanitizeDigits } from '@/utils/validation';
import { INCOME_RANGE_OPTIONS, OCCUPATION_SECTOR_OPTIONS } from '@/features/members/components/SocioEconomicSection';
import {
  EARLIEST_DOB,
  LATEST_DOB,
  healthNotesCopy,
  isOtherEducation,
  isOtherRelationship,
  needsHealthNotes,
} from '@/features/members/memberFormFields';
import { DEFAULT_EDUCATION } from '@/features/members/memberImport';
import { FamilyMemberFormData, familyMemberPayload, familyMemberSchema } from '../familyMemberForm';

const NOT_SET = { value: '', label: 'Not set' };

// The blank choice is needed: without it the form would read an untouched dropdown as Male.
const GENDERS = [
  { value: '', label: 'Select gender' },
  { value: 'male', label: 'Male' },
  { value: 'female', label: 'Female' },
];

// The same choices the Mahallu admin's member form offers.
const RELATIONSHIPS = [
  NOT_SET,
  { value: 'spouse', label: 'Spouse' },
  { value: 'son', label: 'Son' },
  { value: 'daughter', label: 'Daughter' },
  { value: 'father', label: 'Father' },
  { value: 'mother', label: 'Mother' },
  { value: 'other', label: 'Other' },
];

const MARITAL_STATUSES = [
  NOT_SET,
  { value: 'single', label: 'Single' },
  { value: 'married', label: 'Married' },
  { value: 'divorced', label: 'Divorced' },
  { value: 'widowed', label: 'Widowed' },
];

const HEALTH_STATUSES = [
  NOT_SET,
  { value: 'healthy', label: 'Healthy' },
  { value: 'under_treatment', label: 'Under treatment' },
  { value: 'chronic', label: 'Chronic illness' },
  { value: 'disabled', label: 'Disabled' },
  { value: 'critical', label: 'Critical' },
  { value: 'recovering', label: 'Recovering' },
];

const BLOOD_GROUPS = [
  NOT_SET,
  ...['A +ve', 'A -ve', 'B +ve', 'B -ve', 'AB +ve', 'AB -ve', 'O +ve', 'O -ve'].map((value) => ({ value, label: value })),
];

interface AddFamilyMemberProps {
  /** The qualifications this Mahallu uses. */
  educationOptions?: string[];
  /** Called after the server confirmed the member was created, so the list can reload. */
  onAdded: () => void;
}

/**
 * The Family Head adds a person to their own family. The server decides the family and Mahallu from the
 * head's own record; this form only describes the person. The person gets no sign-in: only the head has one.
 */
export default function AddFamilyMember({ educationOptions, onAdded }: AddFamilyMemberProps) {
  const [open, setOpen] = useState(false);
  const [formError, setFormError] = useState('');

  const {
    register,
    handleSubmit,
    watch,
    setValue,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<FamilyMemberFormData>({ resolver: zodResolver(familyMemberSchema) });

  const [relationship, maritalStatus, healthStatus, education] = watch([
    'relationship',
    'maritalStatus',
    'healthStatus',
    'education',
  ]);

  const qualifications = educationOptions?.length ? educationOptions : DEFAULT_EDUCATION;

  const finish = () => {
    setOpen(false);
    reset();
    setFormError('');
  };

  const close = () => {
    if (!isSubmitting) finish();
  };

  const submit = async (data: FamilyMemberFormData) => {
    setFormError('');
    try {
      const result = await memberPortalService.addFamilyMember(familyMemberPayload(data));
      toast.success(result.message);
      finish();
      onAdded();
    } catch (err) {
      setFormError(errorMessage(err, { action: 'add the family member' }));
    }
  };

  return (
    <>
      <Button icon={<FiUserPlus />} collapseLabel onClick={() => setOpen(true)}>
        Add family member
      </Button>

      <Modal
        isOpen={open}
        onClose={close}
        title="Add a family member"
        description="They will be added to your family."
        size="lg"
        disableBackdropClose
        footer={
          <>
            <Button variant="outline" onClick={close} disabled={isSubmitting}>
              Cancel
            </Button>
            <Button type="submit" form="add-family-member-form" isLoading={isSubmitting} loadingText="Adding">
              Add member
            </Button>
          </>
        }
      >
        <form id="add-family-member-form" onSubmit={handleSubmit(submit)} noValidate>
          {formError && (
            <Alert variant="error" title="Couldn't add the member" className="mb-4">
              {formError}
            </Alert>
          )}

          <FormSection title="Personal details" alwaysOpen>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Input label="Full name" {...register('name')} error={errors.name?.message} required autoComplete="off" />
              <Input
                label="Name in Malayalam"
                {...register('nameMl')}
                error={errors.nameMl?.message}
                required
                placeholder="അഹമ്മദ് അലി"
                className="font-malayalam"
                autoComplete="off"
              />
              <Select
                label="Relationship to you"
                options={RELATIONSHIPS}
                {...register('relationship')}
                error={errors.relationship?.message}
              />
              {isOtherRelationship(relationship) && (
                <Input
                  label="Relationship (specify)"
                  {...register('relationshipOther')}
                  error={errors.relationshipOther?.message}
                  required
                  maxLength={100}
                  placeholder="e.g. Grandmother"
                />
              )}
              <Select
                label="Gender"
                options={GENDERS}
                {...register('gender')}
                error={errors.gender?.message}
                required
              />
              <DatePicker
                label="Date of birth"
                value={watch('dateOfBirth') || ''}
                onChange={(value) => setValue('dateOfBirth', value, { shouldValidate: true, shouldDirty: true })}
                error={errors.dateOfBirth?.message}
                required
                helperText="The age is worked out from it."
                captionLayout="dropdown"
                minDate={EARLIEST_DOB}
                maxDate={LATEST_DOB}
                startMonth={EARLIEST_DOB}
                endMonth={LATEST_DOB}
              />
              <Input
                label="Phone"
                type="tel"
                inputMode="numeric"
                {...register('phone')}
                onChange={(event) =>
                  setValue('phone', sanitizeDigits(event.target.value, 10), { shouldValidate: true, shouldDirty: true })
                }
                error={errors.phone?.message}
                required
                maxLength={10}
                placeholder="9876543210"
                helperText="A child can use a parent’s number."
              />
            </div>
          </FormSection>

          <FormSection title="Marriage and health" hint="Optional" defaultOpen={false}>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Select label="Marital status" options={MARITAL_STATUSES} {...register('maritalStatus')} />
              {maritalStatus && maritalStatus !== 'single' && (
                <Input
                  label="Number of marriages"
                  type="number"
                  min={0}
                  max={20}
                  {...register('marriageCount', { valueAsNumber: true })}
                  error={errors.marriageCount?.message}
                />
              )}
              <Select label="Blood group" options={BLOOD_GROUPS} {...register('bloodGroup')} />
              <Select label="Health status" options={HEALTH_STATUSES} {...register('healthStatus')} />
              {needsHealthNotes(healthStatus) && (
                <div className="sm:col-span-2">
                  <Input
                    label={healthNotesCopy(healthStatus).label}
                    placeholder={healthNotesCopy(healthStatus).placeholder}
                    {...register('healthNotes')}
                    error={errors.healthNotes?.message}
                    maxLength={500}
                  />
                </div>
              )}
            </div>
          </FormSection>

          <FormSection title="Education and work" hint="Optional" defaultOpen={false}>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Select
                label="Qualification"
                options={[
                  NOT_SET,
                  ...qualifications.map((value) => ({ value, label: value })),
                  { value: 'other', label: 'Other' },
                ]}
                {...register('education')}
              />
              {isOtherEducation(education) && (
                <Input
                  label="Qualification (specify)"
                  {...register('educationOther')}
                  error={errors.educationOther?.message}
                  maxLength={150}
                  placeholder="e.g. B.Tech, M.A."
                />
              )}
              <Input
                label="School or college"
                {...register('externalInstitution')}
                error={errors.externalInstitution?.message}
                maxLength={150}
                placeholder="If they are studying now"
              />
              <Input label="Occupation" {...register('occupation')} maxLength={200} placeholder="e.g. Teacher" />
              <Select label="Occupation sector" options={OCCUPATION_SECTOR_OPTIONS} {...register('occupationSector')} />
              <Select label="Monthly income" options={INCOME_RANGE_OPTIONS} {...register('monthlyIncomeRange')} />
              <Input label="Skills" {...register('skills')} maxLength={500} placeholder="Comma separated, e.g. plumbing, driving" />
            </div>
          </FormSection>
        </form>
      </Modal>
    </>
  );
}
