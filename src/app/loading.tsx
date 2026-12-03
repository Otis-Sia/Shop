export default function Loading() {
  return (
    <div className="min-h-[60vh] flex flex-col items-center justify-center p-8 bg-background text-on-surface">
      <div className="w-12 h-12 border-4 border-surface-container-highest border-t-primary-container rounded-full animate-spin mb-4" />
      <p className="font-headline-md font-bold text-xs uppercase tracking-widest text-secondary animate-pulse">
        Loading...
      </p>
    </div>
  );
}
