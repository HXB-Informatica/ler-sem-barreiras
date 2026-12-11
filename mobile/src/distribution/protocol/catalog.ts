import { RESOURCE_APP_UPDATE, RESOURCE_STORY } from './constants';
import type { CatalogResource, ResourceType } from './messages';

export type LocalStoryRef = {
  id: string;
  title: string;
  updatedAtEpochMs: number;
};

export type CatalogPresence = 'new' | 'present' | 'changed';

export type ClassifiedResource = CatalogResource & {
  presence: CatalogPresence;
};

export function classifyCatalog(
  resources: readonly CatalogResource[],
  local: readonly LocalStoryRef[],
  shaByContentId: Readonly<Record<string, string>> = {},
): ClassifiedResource[] {
  const byId = new Map(local.map(item => [item.id, item]));
  return resources.filter(resource => resource.type !== RESOURCE_APP_UPDATE).map(resource => {
    const known = byId.get(resource.id);
    const sameBytes = shaByContentId[resource.id]?.toLowerCase() === resource.sha256.toLowerCase();
    let presence: CatalogPresence = 'new';
    if (known && (sameBytes || known.updatedAtEpochMs === resource.updatedAtEpochMs)) {
      presence = 'present';
    } else if (known) {
      presence = 'changed';
    }
    return { ...resource, presence };
  });
}

export function storyResource(input: {
  id: string;
  title: string;
  createdAtEpochMs: number;
  updatedAtEpochMs: number;
  sizeBytes: number;
  sha256: string;
  syncStatus: string;
  published: boolean;
  durationMs: number;
}): CatalogResource {
  return {
    type: RESOURCE_STORY,
    version: 1,
    ...input,
  };
}

export function isServedType(type: string): type is ResourceType {
  return type === RESOURCE_STORY || type === RESOURCE_APP_UPDATE;
}
