import { useState, useEffect } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { requiredGenderSchema } from '../memberGender';
import { requiredDateOfBirthSchema, requiredNameMlSchema, requiredPhoneSchema } from '../memberRequired';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { FiSave } from 'react-icons/fi';
import { RiHome5Line, RiLock2Line } from 'react-icons/ri';
import Card from '@/components/ui/Card';
import Button from '@/components/ui/Button';
import Input from '@/components/ui/Input';
import Select from '@/components/ui/Select';
import Alert from '@/components/ui/Alert';
import Checkbox from '@/components/ui/Checkbox';
import FormSection from '@/components/ui/FormSection';
import RadioCardGroup from '@/components/ui/RadioCardGroup';
import DatePicker from '@/components/ui/DatePicker';
import QuickAddFamily from '@/components/quick-add/QuickAddFamily';
import { ROUTES } from '@/constants/routes';
import SocioEconomicSection from '../components/SocioEconomicSection';
import { socioEconomicSchemaFields, normalizeSocioEconomic } from '../socioEconomicFields';
import {
  conditionalSchemaFields,
  withConditionalRules,
  normalizeConditionalFields,
  isOtherRelationship,
  isOtherEducation,
  needsHealthNotes,
  healthNotesCopy,
  calculateAge,
  EARLIEST_DOB,
  LATEST_DOB,
} from '../memberFormFields';
import { memberService } from '@/services/memberService';
import { familyService } from '@/services/familyService';
import { tenantService } from '@/services/tenantService';
import { instituteService } from '@/services/instituteService';
import { fetchAllPages } from '@/services/api';
import { Family } from '@/types';
import { useAuthStore } from '@/store/authStore';
import { getTenantId as extractTenantId } from '@/utils/tenantHelper';
import { errorMessage } from '@/utils/errors';
import { toast } from '@/store/toastStore';
import PageHeader from '@/components/layout/PageHeader';
import { toTitleCase } from '@/utils/format';
import { sanitizeDigits } from '@/utils/validation';

const memberSchemaShape = z.object({
  name: z.string().max(200, 'Please keep the name to 200 characters or less.').min(1, 'Enter the member’s name'),
  nameMl: requiredNameMlSchema,
  familyId: z.string().max(200, 'Please keep the family to 200 characters or less.').min(1, 'Choose a family'),
  familyName: z.string().max(200, 'Please keep the family name to 200 characters or less.').optional(),
  age: z.preprocess(
    (val) => (val === '' || Number.isNaN(val) ? undefined : val),
    z.number().min(0).max(150).optional()
  ),
  gender: requiredGenderSchema,
  bloodGroup: z
    .enum(['A +ve', 'A -ve', 'B +ve', 'B -ve', 'AB +ve', 'AB -ve', 'O +ve', 'O -ve'])
    .optional()
    .or(z.literal('')),
  healthStatus: z.string().max(200, 'Please keep the health status to 200 characters or less.').optional(),
  phone: requiredPhoneSchema,
  education: z.string().max(200, 'Please keep the education to 200 characters or less.').optional(),
  maritalStatus: z.enum(['single', 'married', 'divorced', 'widowed']).optional().or(z.literal('')),
  marriageCount: z.preprocess(
    (val) => (val === '' || Number.isNaN(val) ? undefined : val),
    z.number().min(0).optional()
  ),
  isOrphan: z.boolean().optional(),
  isDead: z.boolean().optional(),
  isFamilyHead: z.boolean().optional(),
  relationship: z
    .enum(['head', 'spouse', 'son', 'daughter', 'father', 'mother', 'other'])
    .optional()
    .or(z.literal('')),
  educationInstitutionId: z.string().max(200, 'Please keep the education institution to 200 characters or less.').optional(),
  localityFacilityId: z.string().max(200, 'Please keep the locality facility to 200 characters or less.').optional(),
  ...socioEconomicSchemaFields,
  ...conditionalSchemaFields,
  // Required on a new member (after the shared, optional edit-form field it replaces).
  dateOfBirth: requiredDateOfBirthSchema,
});

const memberSchema = withConditionalRules(memberSchemaShape);

// Inferred off the plain object shape (not the superRefine wrapper) so the
// concrete object type survives — resolving it off the wrapped ZodEffects
// schema degrades every `errors.<field>` to a loose FieldErrorsImpl union.
type MemberFormData = z.infer<typeof memberSchemaShape>;

export default function CreateMember() {
  const navigate = useNavigate();
  const { user, isSuperAdmin } = useAuthStore();
  const [error, setError] = useState<string | null>(null);
  const [families, setFamilies] = useState<Family[]>([]);
  const [loadingFamilies, setLoadingFamilies] = useState(true);
  const [educationOptions, setEducationOptions] = useState<string[]>([]);
  const [institutes, setInstitutes] = useState<any[]>([]);
  const [tenantId, setTenantId] = useState<string | null>(null);
  const [addFamilyOpen, setAddFamilyOpen] = useState(false);
  const [studyPlace, setStudyPlace] = useState('');

  /* Opened from a family's page ("Add member"), the family is already known:
   * it is filled in and locked rather than asked for again. */
  const [searchParams] = useSearchParams();
  const presetFamilyId = searchParams.get('familyId');
  /* Where to go when done: back to that family, or to the members list. */
  const returnPath = presetFamilyId ? ROUTES.FAMILIES.DETAIL(presetFamilyId) : ROUTES.MEMBERS.LIST;

  const {
    register,
    handleSubmit,
    watch,
    setValue,
    formState: { errors, isSubmitting, isDirty },
  } = useForm<MemberFormData>({
    resolver: zodResolver(memberSchema),
    defaultValues: presetFamilyId ? { familyId: presetFamilyId } : undefined,
  });

  const selectedFamilyId = watch('familyId');
  const maritalStatus = watch('maritalStatus');
  const relationship = watch('relationship');
  const healthStatus = watch('healthStatus');
  const education = watch('education');
  const dateOfBirth = watch('dateOfBirth');
  const isFamilyHead = watch('isFamilyHead');
  const selectedFamily = families.find((f) => f.id === selectedFamilyId);
  const selectedFamilyName = selectedFamily?.houseName;

  useEffect(() => {
    fetchFamilies();
  }, []);

  useEffect(() => {
    if (selectedFamily) setValue('familyName', selectedFamily.houseName);
  }, [selectedFamily, setValue]);

  /* Age becomes a derived, read-only value once a date of birth is set. */
  useEffect(() => {
    const derivedAge = calculateAge(dateOfBirth);
    if (derivedAge !== undefined) setValue('age', derivedAge, { shouldValidate: true });
  }, [dateOfBirth, setValue]);

  /* Warn before discarding a partly filled form. */
  useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (isDirty && !isSubmitting) {
        event.preventDefault();
        event.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [isDirty, isSubmitting]);

  const fetchFamilies = async () => {
    try {
      setLoadingFamilies(true);
      // Every family and institute, not just the API's default page of 10 of each.
      // A survey user may not list institutes: that must not cost them the families.
      const [allFamilies, allInstitutes] = await Promise.all([
        fetchAllPages((p) => familyService.getAll(p)),
        fetchAllPages((p) => instituteService.getAll(p)).catch(() => []),
      ]);
      setFamilies(allFamilies);
      setInstitutes(allInstitutes);

      const { currentTenantId, user } = useAuthStore.getState();
      const tid = extractTenantId(user, currentTenantId);
      setTenantId(tid);
      if (tid) {
        try {
          const tenantData = await tenantService.getById(tid);
          setEducationOptions(
            tenantData.settings?.educationOptions || [
              'Below SSLC',
              'SSLC',
              'Plus Two',
              'Degree',
              'Diploma',
              'Post Graduation',
              'Doctorate',
              'MBBS',
            ]
          );
        } catch {
          // Falls back to the defaults above.
        }
      }
    } catch {
      setFamilies([]);
    } finally {
      setLoadingFamilies(false);
    }
  };

  const onSubmit = async (data: MemberFormData) => {
    try {
      setError(null);
      const memberData = {
        ...Object.fromEntries(
          Object.entries({
            ...data,
            age: data.age == null || Number.isNaN(data.age) ? undefined : Number(data.age),
            gender: data.gender,
            bloodGroup: data.bloodGroup === '' ? undefined : data.bloodGroup,
            maritalStatus: data.maritalStatus === '' ? undefined : data.maritalStatus,
            marriageCount:
              data.marriageCount == null || Number.isNaN(data.marriageCount)
                ? undefined
                : Number(data.marriageCount),
            ...normalizeSocioEconomic(data),
          }).filter(([, v]) => v !== '' && v !== undefined && !(typeof v === 'number' && Number.isNaN(v)))
        ),
        // Kept out of the filter above: relationshipOther/healthNotes send ''
        // (not undefined) so the server clears a stale value, per normalizeConditionalFields.
        ...normalizeConditionalFields(data),
      };
      const created = await memberService.create(memberData);
      if (data.isFamilyHead && (isSuperAdmin || user?.role === 'mahall')) {
        // A family head gets a sign-in: land on their page, where it is shown and can be shared.
        toast.success('Family head saved. Their sign-in details are ready to share.');
        navigate(ROUTES.MEMBERS.DETAIL(created.id));
        return;
      }
      // Creating a family toasts; creating a member used to navigate silently.
      // Only the Mahallu admin sees a head's sign-in details (MemberDetail), so a survey user is told who has them.
      toast.success(data.isFamilyHead ? 'Family head saved. The Mahallu admin can share their sign-in details.' : 'Member saved');
      navigate(returnPath);
    } catch (err: any) {
      setError(errorMessage(err, { action: 'save this member' }));
    }
  };

  /* Unsaved edits are confirmed by the form modal's discard dialog (FormModalRoute). */
  const handleCancel = () => navigate(returnPath);

  const genderOptions = [
    { value: 'male', label: 'Male' },
    { value: 'female', label: 'Female' },
  ];

  const bloodGroupOptions = [
    { value: 'A +ve', label: 'A +ve' },
    { value: 'A -ve', label: 'A -ve' },
    { value: 'B +ve', label: 'B +ve' },
    { value: 'B -ve', label: 'B -ve' },
    { value: 'AB +ve', label: 'AB +ve' },
    { value: 'AB -ve', label: 'AB -ve' },
    { value: 'O +ve', label: 'O +ve' },
    { value: 'O -ve', label: 'O -ve' },
  ];

  const maritalStatusOptions = [
    { value: '', label: 'Not set' },
    { value: 'single', label: 'Single' },
    { value: 'married', label: 'Married' },
    { value: 'divorced', label: 'Divorced' },
    { value: 'widowed', label: 'Widowed' },
  ];

  const healthStatusOptions = [
    { value: '', label: 'Not set' },
    { value: 'healthy', label: 'Healthy' },
    { value: 'under_treatment', label: 'Under treatment' },
    { value: 'chronic', label: 'Chronic illness' },
    { value: 'disabled', label: 'Disabled' },
    { value: 'critical', label: 'Critical' },
    { value: 'recovering', label: 'Recovering' },
  ];

  const familyOptions = [
    { value: '', label: 'Choose a family' },
    ...families.map((family) => ({
      value: family.id,
      label: `${toTitleCase(family.houseName)}${family.mahallId ? ` (${family.mahallId})` : ''}`,
    })),
  ];

  /* A super admin with no Mahallu picked in the tenant switcher has no
   * `tenantId` — `getTenantId` already tells us this for free, before the
   * user ever fills in the form. Letting them submit anyway meant the
   * backend correctly rejected it (it has no tenant to create the member
   * under) and the generic 403 copy — "You don't have permission... contact
   * your Mahallu admin" — misrepresented a routine prerequisite as a
   * permissions problem. A Mahall/Survey/Institute admin's own tenantId
   * always resolves regardless of the switcher, so this never fires for
   * them. */
  const needsTenantSelection = isSuperAdmin && !tenantId;

  return (
    <>
      <PageHeader
        title="New member"
        description="The family and the personal details (name, name in Malayalam, date of birth, phone and gender) are required. Everything else can be added later."
        breadcrumbs={[{ label: 'Members', path: ROUTES.MEMBERS.LIST }]}
      />

      {!loadingFamilies && needsTenantSelection ? (
        <Card padding="lg">
          <Alert variant="info" title="Select a Mahallu first">
            Please select a Mahallu from the top menu before adding a new member.
          </Alert>
        </Card>
      ) : (

      <form onSubmit={handleSubmit(onSubmit)} className="pb-24">
        <Card padding="lg">
          {error && (
            <Alert variant="error" title="Couldn’t save this member" className="mb-4">
              {error}
            </Alert>
          )}

          {/* Required. Opens expanded; the rest of the form starts collapsed, so
              the ~30 fields no longer land on one screen. */}
          <FormSection
            title="Identity"
            description="Who this member is and which household they belong to."
            alwaysOpen
          >
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {presetFamilyId ? (
                <div className="md:col-span-2">
                  <input type="hidden" {...register('familyId')} />
                  <p className="mb-1.5 text-label font-medium text-foreground/90">Family</p>
                  <div className="flex items-center gap-3 rounded-lg border border-primary/20 bg-primary/5 px-3 py-2.5">
                    <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg bg-card text-primary shadow-sm">
                      <RiHome5Line className="h-[18px] w-[18px]" aria-hidden="true" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold text-foreground">
                        {selectedFamily ? toTitleCase(selectedFamily.houseName) : loadingFamilies ? 'Loading family…' : 'Selected family'}
                      </p>
                      <p className="truncate text-xs text-muted-foreground">
                        {[selectedFamily?.mahallId, selectedFamily?.area && toTitleCase(selectedFamily.area)]
                          .filter(Boolean)
                          .join(' · ') || 'Adding a member to this household'}
                      </p>
                    </div>
                    <RiLock2Line className="h-4 w-4 flex-shrink-0 text-muted-foreground" aria-label="Set from the family page" />
                  </div>
                  {errors.familyId?.message && <p className="mt-1.5 text-xs text-destructive">{errors.familyId.message}</p>}
                </div>
              ) : (
                <div className="md:col-span-2">
                  <Select
                    label="Family"
                    options={familyOptions}
                    value={watch('familyId') || ''}
                    onAddNew={() => setAddFamilyOpen(true)}
                    addNewLabel="Add family"
                    {...register('familyId')}
                    error={errors.familyId?.message}
                    required
                    disabled={loadingFamilies}
                  />
                </div>
              )}

              {/* Derived from the chosen family — read-only text, not a disabled
                  required input carrying a red asterisk nobody can satisfy. */}
              {selectedFamilyName && !presetFamilyId && (
                <div className="rounded-md border border-border bg-muted/40 px-3 py-2 md:col-span-2">
                  <p className="text-xs text-muted-foreground">Household</p>
                  <p className="text-sm font-medium text-foreground">{toTitleCase(selectedFamilyName)}</p>
                </div>
              )}

              {selectedFamilyId && (
                <div className="md:col-span-2">
                  <Checkbox
                    label="Family head"
                    {...register('isFamilyHead')}
                    disabled={Boolean(selectedFamily?.familyHead)}
                    helperText={
                      selectedFamily?.familyHead
                        ? `${toTitleCase(selectedFamily.familyHead)} is already the head of this family.`
                        : 'Only the family head can sign in. A sign-in is created for them when you save.'
                    }
                  />
                </div>
              )}

              <Input
                label="Full name"
                {...register('name')}
                error={errors.name?.message}
                required
                placeholder="Ahmed Ali"
              />

              {/* The Malayalam name was hidden with `display: none` while still
                  registered and submitted. It is either part of the product or
                  it is not; the CSV importer and the loaded fonts say it is. */}
              <Input
                label="Name in Malayalam"
                {...register('nameMl')}
                placeholder="അഹമ്മദ് അലി"
                className="font-malayalam"
                error={errors.nameMl?.message}
                required
                helperText="Used on certificates printed in Malayalam."
              />

              <DatePicker
                label="Date of birth"
                value={dateOfBirth || ''}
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
                label="Age"
                type="number"
                {...register('age', { valueAsNumber: true })}
                error={errors.age?.message}
                min={0}
                max={150}
                disabled
                placeholder="Fills in from the date of birth"
                helperText={dateOfBirth ? 'Calculated from date of birth.' : undefined}
              />

              <Input
                label="Phone"
                type="tel"
                inputMode="numeric"
                {...register('phone')}
                onChange={(e) => setValue('phone', sanitizeDigits(e.target.value, 10), { shouldValidate: true, shouldDirty: true })}
                error={errors.phone?.message}
                placeholder="9876543210"
                maxLength={10}
                required
                helperText={isFamilyHead ? 'The family head signs in with this number.' : 'A child can use a parent’s number.'}
              />

              <RadioCardGroup
                label="Gender"
                required
                options={genderOptions}
                value={watch('gender') || ''}
                onChange={(value) => setValue('gender', value as 'male' | 'female')}
                error={errors.gender?.message}
                columns={2}
              />
            </div>
          </FormSection>

          <FormSection
            title="Household and status"
            description="Relationship, marital status and health."
            hint="Optional"
            defaultOpen={false}
          >
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <Select
                label="Relationship to head"
                {...register('relationship')}
                options={[
                  { value: '', label: 'Not set' },
                  { value: 'head', label: 'Head' },
                  { value: 'spouse', label: 'Spouse' },
                  { value: 'son', label: 'Son' },
                  { value: 'daughter', label: 'Daughter' },
                  { value: 'father', label: 'Father' },
                  { value: 'mother', label: 'Mother' },
                  { value: 'other', label: 'Other' },
                ]}
              />

              {/* Only asked when the relationship dropdown is on 'other'. */}
              {isOtherRelationship(relationship) && (
                <Input
                  label="Relationship (specify)"
                  {...register('relationshipOther')}
                  error={errors.relationshipOther?.message}
                  required
                  placeholder="e.g. Grandmother"
                />
              )}

              <Select label="Marital status" {...register('maritalStatus')} options={maritalStatusOptions} />

              {/* Only asked when the marital status implies it. */}
              {maritalStatus && maritalStatus !== 'single' && (
                <Input
                  label="Number of marriages"
                  type="number"
                  min={0}
                  {...register('marriageCount', { valueAsNumber: true })}
                />
              )}

              <Select label="Health status" {...register('healthStatus')} options={healthStatusOptions} />

              {/* Only asked when the health status isn't 'healthy'; relabels itself for 'disabled'. */}
              {needsHealthNotes(healthStatus) && (
                <div className="md:col-span-2">
                  <Input
                    label={healthNotesCopy(healthStatus).label}
                    {...register('healthNotes')}
                    error={errors.healthNotes?.message}
                    placeholder={healthNotesCopy(healthStatus).placeholder}
                    helperText={healthNotesCopy(healthStatus).helperText}
                  />
                </div>
              )}

              <div className="md:col-span-2">
                <RadioCardGroup
                  label="Blood group"
                  options={bloodGroupOptions}
                  value={watch('bloodGroup') || ''}
                  onChange={(value) => setValue('bloodGroup', value as any)}
                  error={errors.bloodGroup?.message}
                  columns={8}
                />
              </div>

              {/* Deceased is set from the edit form only, once a member record exists. */}
              <div className="flex flex-wrap items-center gap-4 md:col-span-2">
                <Checkbox label="Orphan" {...register('isOrphan')} />
              </div>
            </div>
          </FormSection>

          <FormSection
            title="Education"
            description="Qualification and where they study."
            hint="Optional"
            defaultOpen={false}
          >
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <Select
                label="Qualification"
                {...register('education')}
                value={watch('education') || ''}
                options={[
                  { value: '', label: 'Not set' },
                  ...educationOptions.map((opt) => ({ value: opt, label: opt })),
                  { value: 'other', label: 'Other' },
                ]}
              />

              {/* Only asked when the qualification dropdown is on 'other'. */}
              {isOtherEducation(education) && (
                <Input
                  label="Qualification (specify)"
                  {...register('educationOther')}
                  error={errors.educationOther?.message}
                  placeholder="e.g. B.Tech, M.A."
                />
              )}

              {/* One choice, then the matching field. The two "Studying at"
                  selects used to sit side by side and could both be filled. */}
              <Select
                label="Studying at"
                options={[
                  { value: '', label: 'Not studying' },
                  { value: 'institute', label: 'A mahallu institute' },
                  { value: 'external', label: 'An outside school or college' },
                ]}
                value={studyPlace}
                onChange={(e) => {
                  setStudyPlace(e.target.value);
                  setValue('educationInstitutionId', '');
                  setValue('externalInstitution', '');
                }}
              />

              {studyPlace === 'institute' && (
                <div className="md:col-span-2">
                  <Select
                    label="Institute"
                    {...register('educationInstitutionId')}
                    options={[
                      { value: '', label: 'Select an institute' },
                      ...institutes.map((inst) => ({ value: inst.id || inst._id, label: toTitleCase(inst.name) })),
                    ]}
                  />
                </div>
              )}

              {studyPlace === 'external' && (
                <div className="md:col-span-2">
                  <Input
                    label="School or college"
                    {...register('externalInstitution')}
                    error={errors.externalInstitution?.message}
                    placeholder="Name of the school or college"
                  />
                </div>
              )}
            </div>
          </FormSection>

          <FormSection
            title="Socio-economic details"
            description="Income, housing and welfare flags used by reports."
            hint="Optional"
            defaultOpen={false}
          >
            <SocioEconomicSection register={register} />
          </FormSection>
        </Card>

        {/* Actions stay in reach instead of sitting at the foot of a long scroll. */}
        {/* bottom-16 on a phone: sits on top of the footer nav (h-16), not under it. */}
        <div className="fixed inset-x-0 bottom-16 z-30 border-t border-border bg-card/95 px-4 py-3 backdrop-blur md:bottom-0 md:pl-64">
          <div className="mx-auto flex gap-2 flex-col-reverse sm:flex-row sm:justify-end sm:gap-2 max-w-content sm:items-center">
            <Button type="button" variant="outline" onClick={handleCancel}>
              Cancel
            </Button>
            <Button type="submit" isLoading={isSubmitting} loadingText="Saving">
              <FiSave className="h-4 w-4" aria-hidden="true" />
              Save member
            </Button>
          </div>
        </div>
      </form>
      )}

      <QuickAddFamily
        open={addFamilyOpen}
        onClose={() => setAddFamilyOpen(false)}
        tenantId={tenantId}
        onCreated={(newFamily) => {
          setFamilies((prev) => [...prev, { id: newFamily.id, houseName: newFamily.label } as Family]);
          setValue('familyId', newFamily.id, { shouldValidate: true });
          setValue('familyName', newFamily.label);
        }}
      />
    </>
  );
}
