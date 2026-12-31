import { FieldPath, FieldPathValue, FieldValues, UseControllerProps, useController } from 'react-hook-form';
import PhoneInput, { PhoneInputProps } from './PhoneInput';

type Props<T extends FieldValues, N extends FieldPath<T>> = Pick<UseControllerProps<T, N>, 'control' | 'name' | 'rules'> &
  Omit<PhoneInputProps, 'name' | 'value' | 'onChange' | 'onBlur' | 'error'>;

/** PhoneInput for a react-hook-form page: `<PhoneField control={control} name="phone" label="Phone" required />`. */
export default function PhoneField<T extends FieldValues, N extends FieldPath<T>>({ control, name, rules, ...props }: Props<T, N>) {
  const { field, fieldState } = useController({ control, name, rules, defaultValue: '' as FieldPathValue<T, N> });
  return <PhoneInput {...props} {...field} error={fieldState.error?.message} />;
}
