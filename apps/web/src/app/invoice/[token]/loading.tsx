import { Loader } from "@/components/settlark-mark";

export default function Loading() {
  return (
    <div className="mx-auto max-w-lg px-4 py-6">
      <Loader variant="page" label="Loading invoice" className="min-h-[60vh]" />
    </div>
  );
}
