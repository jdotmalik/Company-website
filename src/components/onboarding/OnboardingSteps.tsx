import { Controller, useFormContext, type FieldPath } from "react-hook-form";
import type { z } from "zod";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { DOCUMENTS, type onboardingSchema } from "@/lib/onboarding/schema";
import Field from "./Field";
import FileUploadField from "./FileUploadField";

export type OnboardingFormValues = z.input<typeof onboardingSchema>;
type Path = FieldPath<OnboardingFormValues>;

/** Reads a (possibly nested) error message for a field path. */
function useFieldError() {
  const { formState } = useFormContext<OnboardingFormValues>();
  return (path: Path): string | undefined => {
    const node = path.split(".").reduce<unknown>((acc, key) => (acc as Record<string, unknown> | undefined)?.[key], formState.errors);
    return (node as { message?: string } | undefined)?.message;
  };
}

function TextField({ path, label, hint, placeholder, type = "text", inputMode, autoComplete, required = false }: {
  path: Path;
  required?: boolean;
  label: string;
  hint?: string;
  placeholder?: string;
  type?: string;
  inputMode?: "text" | "tel" | "email" | "numeric";
  autoComplete?: string;
}) {
  const { register } = useFormContext<OnboardingFormValues>();
  const errorFor = useFieldError();
  const error = errorFor(path);
  const id = path.replace(/\./g, "-");
  return (
    <Field id={id} label={label} hint={hint} error={error} required={required}>
      <Input
        aria-required={required}
        id={id}
        type={type}
        inputMode={inputMode}
        autoComplete={autoComplete}
        placeholder={placeholder}
        aria-invalid={Boolean(error)}
        aria-describedby={error ? `${id}-error` : undefined}
        className="h-11 rounded-lg border-gray-200 bg-white focus-visible:ring-tribe-blue"
        {...register(path)}
      />
    </Field>
  );
}

export function PersonalStep() {
  const { register } = useFormContext<OnboardingFormValues>();
  const errorFor = useFieldError();
  return (
    <div className="grid gap-6 md:grid-cols-2">
      <TextField required path="fullName" label="Name (as per CNIC)" placeholder="Muhammad Ali" autoComplete="name" />
      <TextField required path="email" label="Email address" type="email" inputMode="email" placeholder="you@example.com" autoComplete="email" hint="We'll use this for your work accounts." />
      <TextField required path="phone" label="Phone number (WhatsApp)" type="tel" inputMode="tel" placeholder="0300-1234567" autoComplete="tel" />
      <TextField required path="cnic" label="CNIC number (with dashes)" inputMode="numeric" placeholder="12345-1234567-1" />
      <TextField required path="currentCity" label="Current city" placeholder="Bahawalpur" autoComplete="address-level2" />
      <Field id="address" label="Complete address" required error={errorFor("address")} className="md:col-span-2">
        <Textarea
          id="address"
          rows={3}
          placeholder="House #, street, area, city"
          autoComplete="street-address"
          aria-invalid={Boolean(errorFor("address"))}
          className="rounded-lg border-gray-200 bg-white focus-visible:ring-tribe-blue"
          {...register("address")}
        />
      </Field>
    </div>
  );
}

const OptionalNote = () => (
  <p className="text-sm text-earth-500">Everything on this page is optional. Fill in what you know.</p>
);

export function JobStep() {
  return (
    <div className="space-y-8">
      <OptionalNote />
      <div className="grid gap-6 md:grid-cols-2">
        <TextField path="jobTitle" label="Exact job title" placeholder="Frontend Developer" />
        <TextField path="agreedSalary" label="Agreed salary" placeholder="PKR 150,000 / month" />
        <TextField path="joiningDate" label="Joining date" type="date" />
      </div>
      <div className="rounded-xl border border-gray-100 bg-gray-50/60 p-5">
        <p className="mb-4 text-xs font-bold uppercase tracking-widest text-earth-500">Salary account</p>
        <div className="grid gap-6 md:grid-cols-2">
          <TextField path="bankName" label="Bank name" placeholder="Meezan Bank" />
          <TextField path="iban" label="Bank account (IBAN)" placeholder="PK36SCBL0000001123456702" hint="24 characters, starting with PK. Spaces are fine." />
        </div>
      </div>
    </div>
  );
}

export function ReferencesStep() {
  return (
    <div className="space-y-6">
      <p className="text-sm text-earth-600">Two managers from your last company who can confirm your work. This page is optional.</p>
      {[0, 1].map((i) => (
        <fieldset key={i} className="rounded-xl border border-gray-100 bg-white p-5 shadow-sm">
          <legend className="px-2 text-xs font-bold uppercase tracking-widest text-tribe-blue">Manager reference {i + 1}</legend>
          <div className="grid gap-6 md:grid-cols-3">
            <TextField path={`references.${i}.name` as Path} label="Full name" placeholder="Ayesha Khan" />
            <TextField path={`references.${i}.jobTitle` as Path} label="Job title" placeholder="Engineering Manager" />
            <TextField path={`references.${i}.contact` as Path} label="Phone or email" placeholder="0300-1234567" />
          </div>
        </fieldset>
      ))}
    </div>
  );
}

export function DocumentsStep({ submissionId, onBusyChange }: { submissionId: string; onBusyChange: (key: string, busy: boolean) => void }) {
  const { control } = useFormContext<OnboardingFormValues>();
  const errorFor = useFieldError();
  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-tribe-blue/20 bg-tribe-blue/5 px-4 py-3 text-sm text-earth-700">
        Upload whatever you have ready. Every document is optional for now, so you can submit without them and share the rest with HR later.
      </div>
      <div className="grid gap-6">
        {DOCUMENTS.map((spec) => (
          <Controller
            key={spec.key}
            control={control}
            name={`documents.${spec.key}` as Path}
            render={({ field }) => (
              <FileUploadField
                spec={spec}
                submissionId={submissionId}
                value={field.value as never}
                error={errorFor(`documents.${spec.key}` as Path)}
                onChange={(v) => field.onChange(v)}
                onBusyChange={(busy) => onBusyChange(spec.key, busy)}
              />
            )}
          />
        ))}
      </div>
      <Controller
        control={control}
        name="confirmAccuracy"
        render={({ field }) => (
          <div className="space-y-1.5 rounded-xl border border-gray-100 bg-gray-50/60 p-4">
            <label className="flex cursor-pointer items-start gap-3 text-sm text-earth-700">
              <Checkbox
                checked={field.value === true}
                onCheckedChange={(v) => field.onChange(v === true)}
                className="mt-0.5 data-[state=checked]:border-tribe-blue data-[state=checked]:bg-tribe-blue"
              />
              I confirm that all the information and documents I've provided are accurate and complete.
            </label>
          </div>
        )}
      />
    </div>
  );
}
