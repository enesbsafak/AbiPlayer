import { describe, expect, it, vi } from 'vitest'
import { createCatalogStore } from '@/catalog/catalog-store'
import { m3uPlaylistToReplacement } from '@/catalog/convert'
import { parseM3U } from './m3u-parser'
import { findM3uEntry, resolveStreamUrl } from './playback'
import { itemAt } from '../../../shared/checked'
import { m3uEntryId, type PlaybackTarget } from '../../../shared/playback'

const FILM_URL = 'http://panel.test/movie/ali/s3cret/7.mkv'
const PLAYLIST = [
  '#EXTM3U',
  '#EXTINF:-1 group-title="Filmler",Film',
  FILM_URL,
  '#EXTINF:-1 group-title="Haber",Kanal',
  'http://panel.test/live/ali/s3cret/1.ts'
].join('\n')

function loadedCatalog() {
  const store = createCatalogStore()
  store.replaceSource('m', m3uPlaylistToReplacement(parseM3U(PLAYLIST, 'm')))
  return store
}

describe('findM3uEntry (F3-02)', () => {
  const target: Extract<PlaybackTarget, { kind: 'm3u' }> = {
    kind: 'm3u',
    sourceId: 'm',
    entryId: m3uEntryId(FILM_URL),
    mediaType: 'vod'
  }

  it('finds the URL of a stored entry in the loaded playlist, by id first', () => {
    const store = loadedCatalog()
    const film = itemAt(store.getItems('m', 'vod'), 0)
    expect(findM3uEntry(target, store, film.id)?.streamUrl).toBe(FILM_URL)
    // The stored id may be stale (the entry moved): the entry id still finds it.
    expect(findM3uEntry(target, store, 'm_m3u_ch_old')?.streamUrl).toBe(FILM_URL)

    const entry = findM3uEntry(target, store)!
    expect(resolveStreamUrl(target, { credentials: null, entryUrl: entry.streamUrl })).toBe(FILM_URL)
  })

  it('resumes grouped episodes by id without scanning lists and checks the hash even for a matching id', () => {
    const store = createCatalogStore()
    const playlist = PLAYLIST + '\n#EXTINF:-1,Deneme S01E01\nhttp://media.test/1.mp4\n#EXTINF:-1,Deneme S01E02\nhttp://media.test/2.mp4'
    const replacement = m3uPlaylistToReplacement(parseM3U(playlist, 'm'))
    store.replaceSource('m', replacement)
    const episodes = replacement.series!.items[0]!.m3uEpisodes!
    const second = episodes[1]!
    const episodeTarget = { ...target, mediaType: 'series' as const, entryId: m3uEntryId(second.streamUrl) }
    const lists = vi.spyOn(store, 'getItems')
    expect(findM3uEntry(episodeTarget, store, second.id)?.id).toBe(second.id)
    expect(lists).not.toHaveBeenCalled()
    expect(findM3uEntry(episodeTarget, store, episodes[0]!.id)?.id).toBe(second.id)
    expect(lists.mock.calls).toEqual([['m', 'series']])
    expect(store.getM3uEpisode('other', second.id)).toBeUndefined()
    store.replaceSource('m', m3uPlaylistToReplacement(parseM3U(PLAYLIST, 'm')))
    expect(store.getM3uEpisode('m', second.id)).toBeUndefined()
    expect(findM3uEntry(episodeTarget, store, second.id)).toBeNull()
  })

  it('publishes the episode index only with a successful batch and discards replaced or removed entries', () => {
    const store = createCatalogStore()
    const playlist = '#EXTINF:-1,Deneme S01E01\nhttp://media.test/1.mp4'
    const item = m3uPlaylistToReplacement(parseM3U(playlist, 'm')).series!.items[0]!
    const episode = item.m3uEpisodes![0]!
    const stage = store.beginReplace(store.beginGeneration('m', 'series'))
    stage.append([item])
    expect(store.getM3uEpisode('m', episode.id)).toBeUndefined()
    expect(stage.finish()).toBe('committed')
    expect(store.getM3uEpisode('m', episode.id)?.seriesRef).toBe(item.id)
    store.commit({ token: store.beginGeneration('m', 'series'), mode: 'partial', items: [{ ...item, m3uEpisodes: [] }] })
    expect(store.getM3uEpisode('m', episode.id)).toBeUndefined()
    const stale = store.beginReplace(store.beginGeneration('m', 'series'))
    stale.append([item])
    store.removeSource('m')
    expect(stale.finish()).toBe('stale')
    expect(store.getM3uEpisode('m', episode.id)).toBeUndefined()
  })

  it('finds nothing before the playlist is loaded or once it no longer lists the entry', () => {
    expect(findM3uEntry(target, createCatalogStore())).toBeNull()
    const store = loadedCatalog()
    expect(findM3uEntry({ ...target, entryId: m3uEntryId('http://elsewhere/2.mkv') }, store)).toBeNull()
    expect(findM3uEntry({ ...target, sourceId: 'other' }, store)).toBeNull()
  })
})
