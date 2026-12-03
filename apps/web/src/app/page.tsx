import { redirect } from "next/navigation";

export default function Home() {
  // The start page picks the user's project (after sign-in).
  redirect("/start");
}
