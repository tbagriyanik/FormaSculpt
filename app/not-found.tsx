import Link from 'next/link';

export default function NotFound() {
  return (
    <main className="w-full h-screen flex flex-col items-center justify-center bg-[#16181d] text-[#f1f3f5] px-6 text-center">
      <h1 className="text-2xl font-semibold tracking-tight">Page not found</h1>
      <p className="text-sm text-[#9aa0ab] mt-2">
        Return to Forma Sculpt to continue working on your 3D model.
      </p>
      <Link
        href="/"
        className="mt-6 px-4 py-2 text-sm font-semibold text-white bg-[#e06c4d] hover:bg-[#eb7e60] rounded-md transition-colors"
      >
        Open Studio
      </Link>
    </main>
  );
}
