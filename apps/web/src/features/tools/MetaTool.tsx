"use client";

import { SiFacebook, SiInstagram } from "react-icons/si";
import { MetaAccess } from "./MetaAccess";
import { useMeta, type MetaService } from "./useMeta";
import { WorkspaceTool } from "./WorkspaceTool";

const TOKEN_STEPS = [
  "On developers.facebook.com, create an app, then open Tools, then Graph API Explorer.",
  "Choose your app, ask for the permissions below, and under “User or Page” choose your Page. For a token that does not expire, first make your user token long-lived (Access Token Tool, Extend).",
];
const SERVICES = {
  facebook: {
    name: "Facebook", look: { icon: SiFacebook, color: "#0866FF" },
    about: "Read your Page's posts and comments, and draft new posts. Nothing is published until a person approves it.",
    permissions: "Permissions: pages_show_list, pages_read_engagement, pages_read_user_content, pages_manage_posts.",
    published: "Posts already published stay on Facebook.",
  },
  instagram: {
    name: "Instagram", look: { icon: SiInstagram, color: "#E4405F" },
    about: "Read recent posts and draft photo posts. Nothing is published until a person approves it.",
    permissions: "Permissions: pages_show_list, instagram_basic, instagram_content_publish. The Instagram account must be a professional account linked to that Page.",
    published: "Posts already published stay on Instagram.",
  },
};

/** The project's Facebook Page or Instagram account: connected once, and who may read it or draft posts. */
export function MetaTool({ service }: { service: MetaService }) {
  const meta = useMeta(service);
  const look = SERVICES[service];
  return (
    <WorkspaceTool
      id={service} name={look.name} look={look.look} about={look.about}
      tool={meta} account={meta.connection?.accountName ?? ""}
      secret={{
        field: "token", label: "Page access token", placeholder: "EAA…",
        steps: [...TOKEN_STEPS, look.permissions, "Copy the Page access token (it starts with EAA) and paste it here."],
      }}
      person={(e) => <MetaAccess employee={e} meta={meta} />}
      disconnectWarning={`Uswah forgets the token and every employee loses access. ${look.published}`}
    />
  );
}
