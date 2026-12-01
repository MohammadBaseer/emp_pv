import { redirect } from "next/navigation";

export default function Home() {
  // Until auth exists, send everyone to the demo project.
  redirect("/p/northstar/team");
}
