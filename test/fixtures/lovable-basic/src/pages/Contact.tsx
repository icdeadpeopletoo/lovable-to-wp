import { supabase } from "@/integrations/supabase/client";
export default function Contact() {
  const submit = async (v: any) => { await supabase.from("leads").insert(v); };
  return <form onSubmit={submit}><input name="email" /></form>;
}
