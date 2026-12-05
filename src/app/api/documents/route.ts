import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth/config';
import { readDocs, writeDocs } from '@/lib/json';

export async function GET() {
  const session = await getServerSession(authOptions);
  if (!session?.user) {
    return NextResponse.json({ error: '未授權存取' }, { status: 401 });
  }
  const docs = readDocs();
  return NextResponse.json(docs.map((doc: any) => ({ id: doc.id, title: doc.title })));
}

export async function POST(request: Request) {
  const session = await getServerSession(authOptions);
  if (!session?.user) {
    return NextResponse.json({ error: '未授權存取' }, { status: 401 });
  }
  const body = await request.json();
  const docs = readDocs();
  const newDoc = {
    id: Date.now().toString(),
    title: body.title || 'Untitled',
    content: { blocks: [] }
  };
  docs.push(newDoc);
  writeDocs(docs);
  return NextResponse.json(newDoc, { status: 201 });
}
