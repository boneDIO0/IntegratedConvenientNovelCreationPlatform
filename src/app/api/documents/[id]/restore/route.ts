import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth/config';
import { readDocs, writeDocs } from '@/lib/json';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await getServerSession(authOptions);
  if (!session?.user) {
    return NextResponse.json({ error: '未授權存取' }, { status: 401 });
  }

  const { id } = await params;
  const { timestamp } = await request.json();
  const docs = readDocs();
  const index = docs.findIndex((d: { id: string }) => d.id === id);

  if (index === -1) {
    return NextResponse.json({ error: 'Document not found' }, { status: 404 });
  }

  const doc = docs[index];
  const version = doc.versions?.find((v: { timestamp: number }) => v.timestamp === timestamp);

  if (!version) {
    return NextResponse.json({ error: 'Version not found' }, { status: 404 });
  }

  // 還原前將目前內容備份進 versions，並確實寫回持久化檔案
  const nextVersions = Array.isArray(doc.versions) ? [...doc.versions] : [];
  if (doc.content) {
    nextVersions.push({
      timestamp: Date.now(),
      content: doc.content,
    });
  }

  docs[index] = {
    ...doc,
    content: version.content,
    updatedAt: Date.now(),
    versions: nextVersions,
  };

  writeDocs(docs);

  return NextResponse.json(docs[index]);
}
