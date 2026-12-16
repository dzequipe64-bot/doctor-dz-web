const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? process.env.SUPABASE_URL ?? '';

export function professionalMediaUrl(path: string | null | undefined) {
  return path && supabaseUrl ? `${supabaseUrl}/storage/v1/object/public/professional-media/${path}` : null;
}

export function facilityMediaUrl(path: string | null | undefined) {
  return path && supabaseUrl ? `${supabaseUrl}/storage/v1/object/public/facility-media/${path}` : null;
}
