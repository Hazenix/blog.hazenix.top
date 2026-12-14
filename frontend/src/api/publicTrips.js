import { getApiBaseURL } from '@/utils/apiConfig'

async function getPublishedTrips(path) {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 30000)
  try {
    const response = await fetch(`${getApiBaseURL()}${path}`, {
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    })
    if (!response.ok) {
      const error = new Error(`HTTP ${response.status}`)
      error.response = { status: response.status }
      throw error
    }
    const result = await response.json()
    if (String(result?.code) !== '200') throw new Error(result?.msg || '行程加载失败')
    return result.data
  } finally {
    clearTimeout(timeout)
  }
}

export const tripApi = {
  list: () => getPublishedTrips('/user/trips'),
  get: slug => getPublishedTrips(`/user/trips/${encodeURIComponent(slug)}`),
}
