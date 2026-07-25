import { getCollection, type CollectionEntry } from 'astro:content';

// Draft convention: an entry whose id starts with "_" (filename starts with an
// underscore) is a draft/template — loaded so the collection is never empty
// (avoids Astro's empty-collection build warning), but excluded from every
// public listing and route. See _example.mdx.
export const isPublished = (entry: { id: string }): boolean =>
  !entry.id.startsWith('_');

/** Published builds, newest first. Adding a build = dropping one .mdx file. */
export async function getBuilds(): Promise<CollectionEntry<'builds'>[]> {
  const builds = await getCollection('builds', isPublished);
  return builds.sort((a, b) => b.data.date.getTime() - a.data.date.getTime());
}

/** Published playbooks, A→Z by title. */
export async function getPlaybooks(): Promise<CollectionEntry<'playbooks'>[]> {
  const playbooks = await getCollection('playbooks', isPublished);
  return playbooks.sort((a, b) => a.data.title.localeCompare(b.data.title));
}
