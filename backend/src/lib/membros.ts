import type { PostgrestError, SupabaseClient } from "@supabase/supabase-js";

export type MembrosDaFamilia = {
  isTitular: boolean;
  userName: string | null;
  /** Nome de cada membro ativo pelo id do usuario, para mostrar quem lancou */
  nomes: Map<string, string>;
};

/** Membros ativos da familia, vistos por quem esta pedindo */
export async function carregarMembros(
  supabase: SupabaseClient,
  familyId: string,
  userId: string,
): Promise<{ data: MembrosDaFamilia; error: null } | { data: null; error: PostgrestError }> {
  const { data, error } = await supabase
    .from("family_members")
    .select("user_id, display_name, invited_email, role")
    .eq("family_id", familyId)
    .eq("status", "ativo");
  if (error) return { data: null, error };

  const nomes = new Map<string, string>(data.map((m) => [m.user_id, m.display_name ?? m.invited_email]));
  const isTitular = data.some((m) => m.user_id === userId && m.role === "titular");
  return { data: { isTitular, userName: nomes.get(userId) ?? null, nomes }, error: null };
}
