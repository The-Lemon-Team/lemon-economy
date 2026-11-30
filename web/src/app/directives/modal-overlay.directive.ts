import { Directive, ElementRef, HostListener, inject, output } from '@angular/core';

@Directive({
  selector: '[appModalOverlay]',
  standalone: true,
})
export class ModalOverlayDirective {
  private readonly host = inject(ElementRef<HTMLElement>);
  readonly dismissed = output<void>();
  private backdropPointerDown = false;

  @HostListener('mousedown', ['$event'])
  onMouseDown(event: MouseEvent): void {
    this.backdropPointerDown = event.target === this.host.nativeElement;
  }

  @HostListener('click', ['$event'])
  onClick(event: MouseEvent): void {
    if (this.backdropPointerDown && event.target === this.host.nativeElement) {
      this.dismissed.emit();
    }
    this.backdropPointerDown = false;
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    this.dismissed.emit();
  }
}
