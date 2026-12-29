import { redirect } from 'next/navigation';

/** Signed-in visitors are passed on from the login page to the page for their role. */
export default function Home() {
  redirect('/login');
}
