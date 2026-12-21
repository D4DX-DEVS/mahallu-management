import { useState, useEffect } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { requiredGenderSchema } from '@/features/members/memberGender';
import { requiredDateOfBirthSchema, requiredNameMlSchema, requiredPhoneSchema } from '@/features/members/memberRequired';
import { EARLIEST_DOB, LATEST_DOB } from '@/features/members/memberFormFields';
import { FiSave, FiX } from 'react-icons/fi';
import Modal from '@/components/ui/Modal';
import Button from '@/components/ui/Button';
import Input from '@/components/ui/Input';
import Select from '@/components/ui/Select';
import DatePicker from '@/components/ui/DatePicker';
import { memberService } from '@/services/memberService';
import { familyService } from '@/services/familyService';
import { fetchAllPages } from '@/services/api';
import { Family, Member } from '@/types';
import { errorMessage } from '@/utils/errors';
import { sanitizeDigits } from '@/utils/validation';

// The same personal details as the New member form: the API refuses a new member without them.
const memberSchema = z.object({
  name: z.string().min(1, 'Name is required'),
  nameMl: requiredNameMlSchema,
  familyId: z.string().min(1, 'Family is required'),
  dateOfBirth: requiredDateOfBirthSchema,
  phone: requiredPhoneSchema,
  gender: requiredGenderSchema,
});

type MemberFormData = z.infer<typeof memberSchema>;

interface Props {
  open: boolean;
  onClose: () => void;
  onCreated: (member: Member) => void;
}

export default function QuickAddMember({ open, onClose, onCreated }: Props) {
  const [error, setError] = useState<string | null>(null);
  const [families, setFamilies] = useState<Family[]>([]);

  const {
    register,
    handleSubmit,
    watch,
    setValue,
    formState: { errors, isSubmitting },
    reset,
  } = useForm<MemberFormData>({
    resolver: zodResolver(memberSchema),
  });

  useEffect(() => {
    if (open) {
      reset();
      fetchFamilies();
    }
  }, [open, reset]);

  const fetchFamilies = async () => {
    try {
      // Every family, not just the API's default page of 10.
      const all = await fetchAllPages((p) => familyService.getAll(p));
      setFamilies(all);
    } catch (err) {
      console.error("Couldn't load families:", err);
      setFamilies([]);
    }
  };

  const onSubmit = async (data: MemberFormData) => {
    try {
      setError(null);
      const selectedFamily = families.find((f) => f.id === data.familyId);

      const cleanedData = Object.fromEntries(
        Object.entries({
          name: data.name,
          nameMl: data.nameMl,
          familyId: data.familyId,
          familyName: selectedFamily?.houseName,
          dateOfBirth: data.dateOfBirth,
          phone: data.phone,
          gender: data.gender,
        }).filter(([_, v]) => v !== '' && v !== undefined)
      );

      const created = await memberService.create(cleanedData);
      onCreated(created);
      onClose();
      reset();
    } catch (err: any) {
      setError(errorMessage(err, { action: 'create member. please try again' }));
    }
  };

  const genderOptions = [
    { value: '', label: 'Select gender' },
    { value: 'male', label: 'Male' },
    { value: 'female', label: 'Female' },
  ];

  const familyOptions = [
    { value: '', label: 'Select family...' },
    ...families.map((family) => ({
      value: family.id,
      label: `${family.houseName}${family.familyHead ? ` - ${family.familyHead}` : ''}`,
    })),
  ];

  return (
    <Modal isOpen={open} onClose={onClose} title="Add New Member" size="md">
      <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
        {error && (
          <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-red-600 text-sm dark:bg-red-900 dark:border-red-700 dark:text-red-200">
            {error}
          </div>
        )}

        <div className="space-y-4">
          <Input
            label="Member Name"
            {...register('name')}
            error={errors.name?.message}
            required
            placeholder="Full Name"
          />

          <Input
            label="Name in Malayalam"
            {...register('nameMl')}
            error={errors.nameMl?.message}
            required
            placeholder="അഹമ്മദ് അലി"
            className="font-malayalam"
          />

          <Select
            label="Family"
            options={familyOptions}
            {...register('familyId')}
            error={errors.familyId?.message}
            required
          />

          <DatePicker
            label="Date of birth"
            value={watch('dateOfBirth') || ''}
            onChange={(value) => setValue('dateOfBirth', value, { shouldValidate: true, shouldDirty: true })}
            error={errors.dateOfBirth?.message}
            required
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
            onChange={(e) => setValue('phone', sanitizeDigits(e.target.value, 10), { shouldValidate: true, shouldDirty: true })}
            error={errors.phone?.message}
            required
            placeholder="9876543210"
            maxLength={10}
            helperText="A child can use a parent’s number."
          />

          <Select
            label="Gender"
            options={genderOptions}
            {...register('gender')}
            error={errors.gender?.message}
            required
          />
        </div>

        <div className="flex gap-2 flex-col-reverse sm:flex-row sm:justify-end sm:gap-3 pt-4 border-t border-gray-200 dark:border-gray-700">
          <Button type="button" variant="outline" onClick={onClose}>
            <FiX className="h-4 w-4 mr-2" />
            Cancel
          </Button>
          <Button type="submit" isLoading={isSubmitting}>
            <FiSave className="h-4 w-4 mr-2" />
            Create Member
          </Button>
        </div>
      </form>
    </Modal>
  );
}
