import request from '@/utils/request'

async function tripRequest(options) {
  const result = await request(options)
  if (String(result?.code) !== '200') {
    throw new Error(result?.msg || '行程操作失败')
  }
  return result.data
}

export const tripApi = {
  list() {
    return tripRequest({ url: '/user/trips', method: 'get', isPublicResource: true })
  },
  get(slug) {
    return tripRequest({
      url: `/user/trips/${encodeURIComponent(slug)}`,
      method: 'get',
      isPublicResource: true
    })
  }
}

export const adminTripApi = {
  page(params) {
    return tripRequest({ url: '/admin/trips/page', method: 'get', params })
  },
  get(id) {
    return tripRequest({ url: `/admin/trips/${encodeURIComponent(id)}`, method: 'get' })
  },
  create(data) {
    return tripRequest({ url: '/admin/trips', method: 'post', data })
  },
  update(id, data) {
    return tripRequest({ url: `/admin/trips/${encodeURIComponent(id)}`, method: 'put', data })
  },
  publish(id, version) {
    return tripRequest({
      url: `/admin/trips/${encodeURIComponent(id)}/publish`,
      method: 'post',
      data: { version }
    })
  },
  unpublish(id, version) {
    return tripRequest({
      url: `/admin/trips/${encodeURIComponent(id)}/unpublish`,
      method: 'post',
      data: { version }
    })
  },
  uploadPhoto(file) {
    const data = new FormData()
    data.append('file', file, file.name)
    return tripRequest({ url: '/admin/trips/photos', method: 'post', data })
  }
}

export function tripErrorMessage(error) {
  if (error?.response?.data?.msg) return error.response.data.msg
  if (error?.response?.status === 409) {
    return '行程内容冲突，请核对最新版本后再保存'
  }
  return error?.message || '行程操作失败，请重试'
}
