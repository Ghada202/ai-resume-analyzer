
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSession } from "@/lib/auth";
import path from "path";

const MAX_FILE_SIZE = 4 * 1024 * 1024;
const MAX_RESUMES_PER_USER = 20;

export async function POST(request: NextRequest) {
  try {
    // 1. Verify candidate session
    const session = await getSession();

    if (!session || session.role !== "CANDIDATE") {
      return NextResponse.json(
        { error: "Accès non autorisé." },
        { status: 401 }
      );
    }

    // 2. Verify candidate account
    const user = await prisma.user.findUnique({
      where: { id: session.userId },
      select: { id: true, role: true },
    });

    if (!user || user.role !== "CANDIDATE") {
      return NextResponse.json(
        { error: "Compte candidat introuvable." },
        { status: 403 }
      );
    }

    // 3. Check upload limit
    const resumeCount = await prisma.resume.count({
      where: { userId: user.id },
    });

    if (resumeCount >= MAX_RESUMES_PER_USER) {
      return NextResponse.json(
        { error: "Vous avez atteint la limite de 20 CV." },
        { status: 400 }
      );
    }

    // 4. Retrieve file
    const formData = await request.formData();
    const file = formData.get("file");

    if (!(file instanceof File)) {
      return NextResponse.json(
        { error: "Veuillez sélectionner un fichier PDF." },
        { status: 400 }
      );
    }

    // 5. Validate file type
    if (
      file.type !== "application/pdf" ||
      !file.name.toLowerCase().endsWith(".pdf")
    ) {
      return NextResponse.json(
        { error: "Seuls les fichiers PDF sont acceptés." },
        { status: 400 }
      );
    }

    // 6. Validate file size
    if (file.size === 0 || file.size > MAX_FILE_SIZE) {
      return NextResponse.json(
        {
          error:
            "Le fichier doit avoir une taille comprise entre 1 octet et 4 Mo.",
        },
        { status: 400 }
      );
    }

    // 7. Read PDF bytes
    const bytes = await file.arrayBuffer();
    const buffer = Buffer.from(bytes);

    // 8. Verify PDF signature
    if (buffer.subarray(0, 5).toString() !== "%PDF-") {
      return NextResponse.json(
        {
          error: "Le fichier sélectionné n'est pas un PDF valide.",
        },
        { status: 400 }
      );
    }

    // 9. Sanitize original filename
    const safeOriginalName =
      path
        .basename(file.name)
        .replace(/[^\p{L}\p{N}._ -]/gu, "_")
        .slice(0, 150) || "resume.pdf";

    // 10. Store PDF directly in PostgreSQL
    const resume = await prisma.resume.create({
      data: {
        fileName: safeOriginalName,
        fileUrl: "",
        fileData: new Uint8Array(bytes),
        fileSize: file.size,
        mimeType: "application/pdf",
        userId: user.id,
      },
      select: {
        id: true,
        fileName: true,
        fileSize: true,
        mimeType: true,
        createdAt: true,
      },
    });

    // 11. Return success response
    return NextResponse.json(
      {
        message: "CV envoyé avec succès.",
        resume,
      },
      { status: 201 }
    );

  } catch (error) {
    console.error("Resume upload error:", error);

    return NextResponse.json(
      {
        error:
          process.env.NODE_ENV === "development" &&
          error instanceof Error
            ? error.message
            : "Une erreur est survenue pendant l'upload du CV.",
      },
      { status: 500 }
    );
  }
}
