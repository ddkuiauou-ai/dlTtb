import Link from "next/link"

export function Footer() {
  return (
    <footer className="mt-12 border-t bg-muted text-muted-foreground">
      <div className="container mx-auto px-4 py-8">
        <div className="flex flex-col md:flex-row justify-between items-center gap-4">
          <div className="text-sm">© 2024 모봄</div>
          <div className="flex flex-wrap justify-center gap-x-4 gap-y-2 text-sm sm:gap-x-6">
            <Link href="/terms" className="hover:text-foreground">
              이용약관
            </Link>
            <Link href="/privacy" className="hover:text-foreground">
              개인정보처리방침
            </Link>
            <Link href="/contact" className="hover:text-foreground">
              문의하기
            </Link>
            <Link href="/about" className="hover:text-foreground">
              서비스 소개
            </Link>
          </div>
        </div>
      </div>
    </footer>
  )
}
