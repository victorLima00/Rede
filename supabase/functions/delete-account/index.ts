import { createClient } from 'npm:@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

function response(body: Record<string, unknown>, status = 200): Response {
  return Response.json(body, { status, headers: corsHeaders })
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (request.method !== 'POST') return response({ code: 'method_not_allowed' }, 405)

  const authorization = request.headers.get('authorization')
  if (!authorization?.startsWith('Bearer ')) return response({ code: 'not_authorized' }, 401)
  const accessToken = authorization.slice('Bearer '.length).trim()
  if (!accessToken) return response({ code: 'not_authorized' }, 401)

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return response({ code: 'invalid_request' }, 400)
  }
  if (
    typeof body !== 'object'
    || body === null
    || !('password' in body)
    || typeof body.password !== 'string'
    || body.password.length === 0
    || body.password.length > 1024
  ) {
    return response({ code: 'invalid_request' }, 400)
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL')
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? Deno.env.get('SUPABASE_PUBLISHABLE_KEY')
  let serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  const secretKeys = Deno.env.get('SUPABASE_SECRET_KEYS')
  if (secretKeys) {
    try {
      const keys = JSON.parse(secretKeys) as Record<string, string>
      serviceRoleKey = keys.default ?? serviceRoleKey
    } catch {
      return response({ code: 'supabase_secret_keys_invalid' }, 500)
    }
  }
  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    return response({ code: 'account_deletion_not_configured' }, 500)
  }

  const userClient = createClient(supabaseUrl, anonKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
  const { data: userData, error: userError } = await userClient.auth.getUser(accessToken)
  if (userError || !userData.user) return response({ code: 'not_authorized' }, 401)
  if (!userData.user.email) return response({ code: 'account_email_required' }, 400)

  const verificationClient = createClient(supabaseUrl, anonKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
  const { data: passwordData, error: passwordError } = await verificationClient.auth.signInWithPassword({
    email: userData.user.email,
    password: body.password,
  })
  if (passwordError) {
    if (passwordError.code === 'invalid_credentials') {
      return response({ code: 'current_password_invalid' }, 401)
    }
    console.error('Account password verification failed', passwordError.code ?? 'unknown')
    return response({ code: 'password_verification_failed' }, 502)
  }
  if (passwordData.user?.id !== userData.user.id) {
    return response({ code: 'current_password_invalid' }, 401)
  }

  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
  const { error: deletionError } = await adminClient.auth.admin.deleteUser(userData.user.id)
  if (deletionError) {
    console.error('Account deletion failed', deletionError.code ?? 'unknown')
    return response({ code: 'account_deletion_failed' }, 500)
  }

  return response({ deleted: true })
})
