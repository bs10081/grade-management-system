import { apiError, ok, privateNoStore } from "@/lib/http";
import { requireUser } from "@/lib/auth";
import { getCurrentUser } from "@/lib/session";
import { withRepository } from "@/lib/repository/provider";
import { listStudentPapers } from "@/lib/domain/paper-service";

export async function GET() {
  try {
    const actor = requireUser(await getCurrentUser());
    return privateNoStore(ok(await withRepository("read", (repo) => listStudentPapers(repo, actor))));
  } catch (error) {
    return privateNoStore(apiError(error));
  }
}
