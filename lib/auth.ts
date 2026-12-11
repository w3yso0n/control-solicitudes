import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { headers } from "next/headers";
import { auth } from "@/auth";
import { verifyMobileToken } from "@/lib/mobile-auth";
import type { Rol } from "@/lib/types";

export type CurrentUser = {
  id: string;
  email: string | null;
  displayName: string | null;
  role: Rol;
};

const ROLES: Rol[] = ["territorio", "cuantiva", "operador", "candidata", "admin"];

function asRol(value: string | null | undefined): Rol {
  if (value && ROLES.includes(value as Rol)) return value as Rol;
  return "territorio";
}

async function findUserById(userId: string) {
  const row = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  return row[0] ?? null;
}

async function getUserIdFromBearerToken(): Promise<string | null> {
  const headerList = await headers();
  const authHeader = headerList.get("authorization");
  if (!authHeader?.startsWith("Bearer ")) return null;

  const token = authHeader.slice("Bearer ".length).trim();
  if (!token) return null;

  return verifyMobileToken(token);
}

export async function getCurrentUser(): Promise<CurrentUser | null> {
  const session = await auth();
  const userId = session?.user?.id ?? (await getUserIdFromBearerToken());
  if (!userId) return null;

  const u = await findUserById(userId);
  // Inactivo: se le corta el acceso aunque tenga sesión o token vigente.
  if (!u || !u.activo) return null;

  return {
    id: u.id,
    email: u.email,
    displayName: u.displayName,
    role: asRol(u.role),
  };
}

export async function getCurrentUserId(): Promise<string | null> {
  const user = await getCurrentUser();
  return user?.id ?? null;
}

export async function requireAdmin(): Promise<
  | { user: CurrentUser }
  | { error: string; status: 401 | 403 }
> {
  const user = await getCurrentUser();
  if (!user) return { error: "No autenticado", status: 401 };
  if (user.role !== "admin") return { error: "No autorizado", status: 403 };
  return { user };
}

export function puedeCapturar(role: Rol): boolean {
  return role === "cuantiva" || role === "admin";
}

export function puedeConsultar(role: Rol): boolean {
  return (
    role === "cuantiva" ||
    role === "operador" ||
    role === "candidata" ||
    role === "admin"
  );
}

export function puedeOperarCumplimiento(role: Rol): boolean {
  return role === "operador" || role === "admin";
}

/** Resoluciones: buscar casos y registrar cómo se resolvieron. */
/** Resoluciones: buscar un caso, marcarlo cumplido y subir evidencia. */
export function puedeResolver(role: Rol): boolean {
  return (
    role === "territorio" ||
    role === "cuantiva" ||
    role === "operador" ||
    role === "admin"
  );
}

export function puedeVerCumplimientos(role: Rol): boolean {
  return role === "operador" || role === "candidata" || role === "admin";
}

export async function requireCuantiva(): Promise<
  | { user: CurrentUser }
  | { error: string; status: 401 | 403 }
> {
  const user = await getCurrentUser();
  if (!user) return { error: "No autenticado", status: 401 };
  if (!puedeCapturar(user.role)) {
    return { error: "No autorizado", status: 403 };
  }
  return { user };
}

export async function requireConsulta(): Promise<
  | { user: CurrentUser }
  | { error: string; status: 401 | 403 }
> {
  const user = await getCurrentUser();
  if (!user) return { error: "No autenticado", status: 401 };
  if (!puedeConsultar(user.role)) {
    return { error: "No autorizado", status: 403 };
  }
  return { user };
}

export async function requireOperador(): Promise<
  | { user: CurrentUser }
  | { error: string; status: 401 | 403 }
> {
  const user = await getCurrentUser();
  if (!user) return { error: "No autenticado", status: 401 };
  if (!puedeOperarCumplimiento(user.role)) {
    return { error: "No autorizado", status: 403 };
  }
  return { user };
}

export async function requireCumplimientos(): Promise<
  | { user: CurrentUser }
  | { error: string; status: 401 | 403 }
> {
  const user = await getCurrentUser();
  if (!user) return { error: "No autenticado", status: 401 };
  if (!puedeVerCumplimientos(user.role)) {
    return { error: "No autorizado", status: 403 };
  }
  return { user };
}

export async function requireResolucion(): Promise<
  | { user: CurrentUser }
  | { error: string; status: 401 | 403 }
> {
  const user = await getCurrentUser();
  if (!user) return { error: "No autenticado", status: 401 };
  if (!puedeResolver(user.role)) {
    return { error: "No autorizado", status: 403 };
  }
  return { user };
}
