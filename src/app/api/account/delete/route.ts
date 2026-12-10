import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

const FLASHCARD_IMAGES_BUCKET = "flashcard-images";

/**
 * Esvazia a pasta do usuário no bucket de imagens de flashcards.
 * O ON DELETE CASCADE de auth.users limpa as tabelas, mas o Storage
 * não tem cascade — sem isto a pasta ficaria órfã (e pública) para sempre.
 */
async function emptyUserFlashcardImages(
  admin: NonNullable<ReturnType<typeof createAdminClient>>,
  userId: string,
): Promise<void> {
  const CHUNK = 100;
  const paths: string[] = [];

  for (let offset = 0; ; offset += CHUNK) {
    const { data, error } = await admin.storage
      .from(FLASHCARD_IMAGES_BUCKET)
      .list(userId, { limit: CHUNK, offset });
    if (error) throw error;
    if (!data || data.length === 0) break;
    // Só objetos reais (marcadores de pasta vêm com id null)
    for (const file of data) {
      if (file.id) paths.push(`${userId}/${file.name}`);
    }
    if (data.length < CHUNK) break;
  }

  for (let i = 0; i < paths.length; i += CHUNK) {
    const { error } = await admin.storage
      .from(FLASHCARD_IMAGES_BUCKET)
      .remove(paths.slice(i, i + CHUNK));
    if (error) throw error;
  }
}

/**
 * Endpoint de exclusão definitiva de conta com confirmação obrigatória de senha.
 * Requisito de alta segurança e conformidade com Google Play Store.
 */
export async function POST(request: Request) {
  try {
    const supabase = await createClient();
    const { data: authData, error: authError } = await supabase.auth.getUser();

    if (authError || !authData.user || !authData.user.email) {
      return NextResponse.json(
        { error: "Não autorizado ou sessão expirada." },
        { status: 401 },
      );
    }

    const body = await request.json().catch(() => ({}));
    const password = typeof body.password === "string" ? body.password.trim() : "";

    if (!password) {
      return NextResponse.json(
        { error: "A senha é obrigatória para autorizar a exclusão da conta." },
        { status: 400 },
      );
    }

    // Valida criptograficamente se a senha confere com a conta no Supabase
    const { error: signInError } = await supabase.auth.signInWithPassword({
      email: authData.user.email,
      password,
    });

    if (signInError) {
      return NextResponse.json(
        { error: "Senha incorreta. A conta não foi excluída por segurança." },
        { status: 403 },
      );
    }

    const userId = authData.user.id;
    const admin = createAdminClient();

    if (!admin) {
      return NextResponse.json(
        { error: "Configuração de administração do servidor não disponível." },
        { status: 500 },
      );
    }

    // Remove as imagens de flashcards do Storage ANTES de excluir o usuário:
    // o cascade limpa as tabelas, mas não o bucket — e depois da exclusão não
    // haveria mais sessão/RLS para autorizar a remoção da pasta.
    try {
      await emptyUserFlashcardImages(admin, userId);
    } catch (err) {
      // Bucket ausente ou falha no Storage não deve travar a exclusão da conta
      console.warn("[account-delete] falha ao limpar imagens do Storage:", err);
    }

    // Exclui o usuário no Supabase Auth.
    // Todas as tabelas vinculadas (perfis, matérias, sessões, blocos, lembretes,
    // questões do caderno e flashcards) possuem ON DELETE CASCADE.
    const { error: deleteError } = await admin.auth.admin.deleteUser(userId);

    if (deleteError) {
      return NextResponse.json(
        { error: deleteError.message || "Falha ao excluir conta." },
        { status: 500 },
      );
    }

    return NextResponse.json({ ok: true, message: "Conta e dados excluídos com sucesso." });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Erro desconhecido ao excluir conta.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
