import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { FormProvider, useForm, type FieldPath } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowLeft, ArrowRight, Briefcase, Check, FileStack, Loader2, Lock, PartyPopper, User, Users } from "lucide-react";
import { Link } from "react-router-dom";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { DOCUMENT_KEYS, HONEYPOT_FIELD, onboardingSchema, type OnboardingSubmission } from "@/lib/onboarding/schema";
import { postJson } from "@/lib/onboarding/upload";
import {
  DocumentsStep,
  JobStep,
  PersonalStep,
  ReferencesStep,
  type OnboardingFormValues,
} from "@/components/onboarding/OnboardingSteps";

type Path = FieldPath<OnboardingFormValues>;

const STEPS: { title: string; blurb: string; icon: typeof User; fields: Path[] }[] = [
  { title: "Personal details", blurb: "Who you are and how to reach you.", icon: User, fields: ["fullName", "email", "phone", "cnic", "currentCity", "address"] },
  { title: "Job & bank", blurb: "Optional: role, salary and bank.", icon: Briefcase, fields: ["jobTitle", "agreedSalary", "joiningDate", "bankName", "iban"] },
  { title: "References", blurb: "Optional: two past managers.", icon: Users, fields: ["references"] },
  { title: "Documents", blurb: "Optional uploads, then submit.", icon: FileStack, fields: [...DOCUMENT_KEYS.map((k) => `documents.${k}` as Path), "confirmAccuracy"] },
];

const EMPTY_REFERENCE = { name: "", jobTitle: "", contact: "" };

/** Ignore Submit clicks this soon after the Documents step appears (double-clicked "Continue"). */
const SUBMIT_GUARD_MS = 1000;

// Start every text field as "" so validation shows field-specific messages, not "Required".
const EMPTY_TEXT_FIELDS = {
  fullName: "", email: "", phone: "", cnic: "", currentCity: "", address: "",
  jobTitle: "", agreedSalary: "", joiningDate: "", bankName: "", iban: "",
};

function StepRail({ current }: { current: number }) {
  return (
    <ol className="flex gap-2 lg:flex-col lg:gap-1">
      {STEPS.map((step, i) => {
        const state = i < current ? "done" : i === current ? "active" : "todo";
        return (
          <li key={step.title} className="flex-1 lg:flex-none">
            <div className={cn("flex items-center gap-3 rounded-xl p-2 transition-colors lg:p-3", state === "active" && "lg:bg-white lg:shadow-sm lg:ring-1 lg:ring-gray-100")}>
              <span className={cn(
                "flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full text-sm font-bold transition-all duration-500",
                state === "done" && "bg-tribe-blue text-white",
                state === "active" && "bg-tribe-blue/10 text-tribe-blue ring-2 ring-tribe-blue",
                state === "todo" && "bg-gray-100 text-earth-400",
              )}>
                {state === "done" ? <Check className="h-4 w-4" /> : i + 1}
              </span>
              <span className="hidden lg:block">
                <span className={cn("block text-sm font-semibold", state === "todo" ? "text-earth-400" : "text-earth-900")}>{step.title}</span>
                <span className="block text-xs text-earth-500">{step.blurb}</span>
              </span>
            </div>
            <span className={cn("mt-2 block h-1 rounded-full lg:hidden", state === "todo" ? "bg-gray-100" : "bg-tribe-blue")} />
          </li>
        );
      })}
    </ol>
  );
}

function SuccessScreen({ name, reference }: { name: string; reference: string }) {
  return (
    <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} className="mx-auto max-w-xl py-10 text-center">
      <span className="mx-auto mb-6 flex h-16 w-16 items-center justify-center rounded-2xl bg-tribe-blue/10 text-tribe-blue">
        <PartyPopper className="h-8 w-8" />
      </span>
      <h2 className="mb-3 font-display text-3xl font-bold text-earth-900">You're all set, {name.split(" ")[0]}!</h2>
      <p className="mb-2 text-earth-600">Your onboarding details and documents have reached our HR team. We'll be in touch before your first day.</p>
      <p className="mb-8 text-sm text-earth-500">Reference: <span className="font-mono font-semibold text-earth-700">{reference}</span></p>
      <Link to="/"><Button className="bg-tribe-blue hover:bg-tribe-blue/90">Back to the homepage</Button></Link>
    </motion.div>
  );
}

const Onboarding = () => {
  const submissionId = useMemo(() => crypto.randomUUID(), []);
  const [step, setStep] = useState(0);
  const [busyUploads, setBusyUploads] = useState<Record<string, boolean>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [done, setDone] = useState<{ name: string; reference: string } | null>(null);

  const methods = useForm<OnboardingFormValues>({
    resolver: zodResolver(onboardingSchema),
    mode: "onTouched",
    defaultValues: { ...EMPTY_TEXT_FIELDS, submissionId, [HONEYPOT_FIELD]: "", references: [EMPTY_REFERENCE, EMPTY_REFERENCE] } as Partial<OnboardingFormValues>,
  });
  const { handleSubmit, trigger, register, formState } = methods;
  const isUploading = Object.values(busyUploads).some(Boolean);
  const isLast = step === STEPS.length - 1;

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, [step, done]);

  // Warn before leaving with a half-filled form.
  useEffect(() => {
    if (done || !formState.isDirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [done, formState.isDirty]);

  // When the last step appeared; a stray second click on "Continue" must not count as "Submit".
  const lastStepShownAt = useRef(0);
  useEffect(() => {
    if (isLast) lastStepShownAt.current = Date.now();
  }, [isLast]);

  const next = async () => {
    if (await trigger(STEPS[step].fields, { shouldFocus: true })) setStep((s) => s + 1);
  };

  const submitToServer = handleSubmit(async (values) => {
    setSubmitError(null);
    try {
      const result = await postJson<{ reference: string }>("/api/onboarding/submit", values as unknown as OnboardingSubmission);
      setDone({ name: values.fullName, reference: result.reference });
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : "Submission failed. Please try again.");
    }
  });

  // Only the explicit Submit button on the last step may send the form. Enter on any
  // earlier step just moves forward, and nothing submits while files are uploading.
  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const submitter = (e.nativeEvent as SubmitEvent).submitter;
    if (!isLast) return void next();
    if (submitter?.dataset.action !== "submit" || isUploading) return;
    if (Date.now() - lastStepShownAt.current < SUBMIT_GUARD_MS) return;
    void submitToServer(e);
  };

  const StepIcon = STEPS[step].icon;

  return (
    <div className="min-h-screen bg-background font-sans">
      <Navbar />

      <section className="relative overflow-hidden bg-gradient-to-b from-earth-900 via-earth-800 to-earth-900 pb-24 pt-28 text-white md:pt-32">
        <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(to_right,white_1px,transparent_1px),linear-gradient(to_bottom,white_1px,transparent_1px)] bg-[size:48px_48px] opacity-[0.05]" />
        <div className="pointer-events-none absolute -right-24 -top-24 h-96 w-96 rounded-full bg-tribe-blue/25 blur-3xl" />
        <div className="container relative mx-auto px-4">
          <span className="mb-4 inline-flex items-center gap-2 rounded-full border border-tribe-blue/40 bg-tribe-blue/20 px-3 py-1 text-xs font-bold uppercase tracking-widest text-tribe-blue">
            <Lock className="h-3.5 w-3.5" /> Employee onboarding
          </span>
          <h1 className="mb-4 max-w-3xl font-display text-4xl font-bold leading-tight md:text-5xl">
            Welcome to the <span className="text-tribe-blue">Tribe</span>.
          </h1>
          <p className="max-w-2xl text-lg text-earth-200">
            We're excited to have you on board. Fill in your details and upload your documents. It takes about 10 minutes, and everything goes straight to our HR team.
          </p>
        </div>
      </section>

      <section className="relative -mt-14 pb-20">
        <div className="container mx-auto px-4">
          <div className="mx-auto grid max-w-6xl gap-6 lg:grid-cols-[260px_1fr]">
            {!done && (
              <aside className="rounded-2xl bg-gray-50 p-3 shadow-lg ring-1 ring-gray-100 lg:sticky lg:top-24 lg:h-fit lg:p-4">
                <StepRail current={step} />
              </aside>
            )}

            <div className={cn("rounded-2xl bg-white p-6 shadow-xl ring-1 ring-gray-100 md:p-10", done && "lg:col-span-2")}>
              {done ? (
                <SuccessScreen name={done.name} reference={done.reference} />
              ) : (
                <FormProvider {...methods}>
                  <form onSubmit={onSubmit} noValidate>
                    <input type="text" tabIndex={-1} autoComplete="off" aria-hidden className="absolute -left-[9999px] h-0 w-0 opacity-0" {...register(HONEYPOT_FIELD)} />

                    <div className="mb-8 flex items-center gap-4 border-b border-gray-100 pb-6">
                      <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-tribe-blue/10 text-tribe-blue">
                        <StepIcon className="h-6 w-6" />
                      </span>
                      <div>
                        <p className="text-xs font-bold uppercase tracking-widest text-earth-400">Step {step + 1} of {STEPS.length}</p>
                        <h2 className="font-display text-2xl font-bold text-earth-900">{STEPS[step].title}</h2>
                      </div>
                    </div>

                    <AnimatePresence mode="wait">
                      <motion.div key={step} initial={{ opacity: 0, x: 24 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -24 }} transition={{ duration: 0.3, ease: [0.16, 1, 0.3, 1] }}>
                        {step === 0 && <PersonalStep />}
                        {step === 1 && <JobStep />}
                        {step === 2 && <ReferencesStep />}
                        {step === 3 && (
                          <DocumentsStep submissionId={submissionId} onBusyChange={(key, busy) => setBusyUploads((b) => ({ ...b, [key]: busy }))} />
                        )}
                      </motion.div>
                    </AnimatePresence>

                    {submitError && (
                      <p role="alert" className="mt-6 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{submitError}</p>
                    )}

                    <div className="mt-10 flex items-center justify-between gap-4 border-t border-gray-100 pt-6">
                      <Button type="button" variant="ghost" onClick={() => setStep((s) => s - 1)} disabled={step === 0 || formState.isSubmitting} className="gap-2 text-earth-600">
                        <ArrowLeft className="h-4 w-4" /> Back
                      </Button>
                      {isLast ? (
                        <Button key="submit" type="submit" data-action="submit" disabled={formState.isSubmitting || isUploading} className="min-w-[170px] gap-2 bg-tribe-blue hover:bg-tribe-blue/90">
                          {formState.isSubmitting ? <><Loader2 className="h-4 w-4 animate-spin" /> Submitting…</> : isUploading ? "Uploading files…" : <>Submit onboarding <Check className="h-4 w-4" /></>}
                        </Button>
                      ) : (
                        <Button key="next" type="button" onClick={next} className="gap-2 bg-tribe-blue hover:bg-tribe-blue/90">
                          Continue <ArrowRight className="h-4 w-4" />
                        </Button>
                      )}
                    </div>
                  </form>
                </FormProvider>
              )}
            </div>
          </div>
          <p className="mx-auto mt-6 flex max-w-6xl items-center justify-center gap-2 text-xs text-earth-500 lg:justify-end">
            <Lock className="h-3.5 w-3.5" /> Your information is sent securely and shared only with our HR team.
          </p>
        </div>
      </section>

      <Footer />
    </div>
  );
};

export default Onboarding;
