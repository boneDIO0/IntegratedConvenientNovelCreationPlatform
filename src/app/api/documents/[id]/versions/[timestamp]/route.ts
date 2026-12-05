import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth/config';
import { readDocs, writeDocs } from '@/lib/json';

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string; timestamp: string }> }
) {
  const session = await getServerSession(authOptions);
  if (!session?.user) {
    return NextResponse.json({ error: '未授權存取' }, { status: 401 });
  }
  const { id, timestamp } = await params;
  const ts = parseInt(timestamp);
  
  const docs = readDocs();
  const index = docs.findIndex((d: any) => d.id === id);

  if (index === -1) {
    return NextResponse.json({ error: 'Document not found' }, { status: 404 });
  }

  const doc = docs[index];
  if (!doc.versions) {
    return NextResponse.json({ error: 'No versions found' }, { status: 404 });
  }

  const filteredVersions = doc.versions.filter((v: any) => v.timestamp !== ts);
  
  if (filteredVersions.length === doc.versions.length) {
    return NextResponse.json({ error: 'Version not found' }, { status: 404 });
  }

  docs[index] = {
    ...doc,
    versions: filteredVersions
  };

  writeDocs(docs);
  return new NextResponse(null, { status: 204 });
}
